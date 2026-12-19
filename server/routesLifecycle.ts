import type { Express } from 'express';
import type { BaselineDiffRow, MocStatus, RiskLevel } from '../src/types/platform';
import { evaluateRequirementQuality } from '../src/utils/normativeEngine';
import {
  type AuthedRequest,
  isGlobalAdmin,
  requireAuth,
  requireProjectAccess,
  requireRoles,
  verifyProjectIdAccess,
} from './auth';
import { query, recordAuditLog, withTransaction } from './db';
import { csvCell, escapeHtml, makeId, sha256 } from './security';

const STAGE_NAMES: Record<number, { name: string; shortName: string }> = {
  1: { name: '1. Triagem Comercial (RFQ e Negociação)', shortName: 'Triagem RFQ' },
  2: { name: '2. Orçamentação e Auditoria Pré-Venda (Escopo x Prazo x Valor)', shortName: 'Orçamentação' },
  3: { name: '3. Homologação Interna e Aceite Contratual (Baseline Rev. 0)', shortName: 'Baseline Rev. 0' },
  4: { name: '4. Engenharia Detalhada e Controle Contínuo de Revisões (Multi-Ano)', shortName: 'Eng. / Revisões' },
  5: { name: '5. Suprimentos, Recebimento e Fabricação', shortName: 'Fabricação' },
  6: { name: '6. Qualidade, PIT, END e Testes', shortName: 'Qualidade / PIT' },
  7: { name: '7. Data Book, Expedição e Lições Aprendidas', shortName: 'Data Book' },
};

const DEFAULT_PROJECT_FOLDERS: Array<{
  code: string;
  displayName: string;
  targetModule: string;
  sortOrder: number;
}> = [
  { code: '01_Comercial_e_Vendas', displayName: '01 · Comercial e Vendas', targetModule: 'auditoria', sortOrder: 1 },
  { code: '02_Especificacoes_e_Revisoes', displayName: '02 · Especificações e Revisões', targetModule: 'biblioteca', sortOrder: 2 },
  { code: '03_Engenharia_e_BOM', displayName: '03 · Engenharia e BOM', targetModule: 'requisitos', sortOrder: 3 },
  { code: '04_Suprimentos_e_Subfornecedores', displayName: '04 · Suprimentos e Subfornecedores', targetModule: 'requisitos', sortOrder: 4 },
  { code: '05_Qualidade_PIT_e_Inspecao', displayName: '05 · Qualidade, PIT e Inspeção', targetModule: 'requisitos', sortOrder: 5 },
  { code: '06_Desvios_RNC_e_Aditivos', displayName: '06 · Desvios, RNC e Aditivos', targetModule: 'moc', sortOrder: 6 },
  { code: '07_DataBook_e_Entrega', displayName: '07 · Data Book e Entrega', targetModule: 'projetos', sortOrder: 7 },
];

const DEFAULT_STAGE_CHECKS: Array<{ stageNumber: number; label: string; ownerRole: string }> = [
  { stageNumber: 1, label: 'Registrar RFQ, cliente, vendedor, prazo desejado e valor preliminar', ownerRole: 'COMERCIAL_VENDAS' },
  { stageNumber: 2, label: 'Cruzar Escopo x Prazo x Valor e listar Ressalvas/Custos Ocultos', ownerRole: 'ORCAMENTACAO_PROPOSTAS' },
  { stageNumber: 3, label: 'Congelar Baseline Contratual Rev. 0 assinada (SHA-256)', ownerRole: 'DIRETORIA_APROVADOR' },
  { stageNumber: 4, label: 'Controlar revisões multi-ano (Rev. N vs Rev. Anterior e Rev. 0)', ownerRole: 'ENGENHARIA_PROJETO' },
  { stageNumber: 5, label: 'Homologar subfornecedores, recebimento de materiais e fabricação', ownerRole: 'SUPRIMENTOS' },
  { stageNumber: 6, label: 'Executar PIT, END, testes hidrostáticos e encerrar RNCs críticas', ownerRole: 'QUALIDADE_INSPECAO' },
  { stageNumber: 7, label: 'Consolidar Data Book, expedir e registrar lições na Memória Recorrente', ownerRole: 'CDOC' },
];

const VALID_MOC_STATUSES: MocStatus[] = [
  'Aberto',
  'Em Análise de Risco',
  'Aprovado',
  'Aprovado com Condições',
  'Rejeitado',
  'Encerrado',
];

const VALID_COMPLIANCE_STATUSES = [
  'CONFORME',
  'PARCIALMENTE_CONFORME',
  'NAO_CONFORME',
  'CONFLITO_NORMATIVO',
  'AUSENTE',
];

export function registerLifecycleRoutes(app: Express) {
  // === PROJETOS & BOM (COM CONTROLE ANTI-IDOR) ===
  app.get('/api/v1/projects', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const admin = isGlobalAdmin(user.role);
      const result = admin
        ? await query(`
            SELECT p.*, b.name as active_baseline_name
            FROM projects p
            LEFT JOIN baselines b ON b.id = p.active_baseline_id
            ORDER BY p.created_at ASC
          `)
        : await query(
            `SELECT p.*, b.name as active_baseline_name
             FROM projects p
             JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
             LEFT JOIN baselines b ON b.id = p.active_baseline_id
             ORDER BY p.created_at ASC`,
            [user.id]
          );

      res.json(
        result.rows.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          clientName: p.client_name || p.operator || '',
          salesOwner: p.sales_owner || '',
          commercialValue: Number(p.commercial_value || 0),
          currency: p.currency || 'BRL',
          contractedDeadline: p.contracted_deadline || '',
          contractDurationYears: Number(p.contract_duration_years || 1),
          folderPrefixS3: p.folder_prefix_s3 || `projects/${p.code}/`,
          statusPrazo: p.status_prazo || 'NO_PRAZO',
          revisionsCount: Number(p.revisions_count || 0),
          aiProviderOverrideId: p.ai_provider_override_id || null,
          field: p.field,
          wellName: p.well_name,
          operator: p.operator,
          waterDepthM: Number(p.water_depth_m),
          pressurePsi: Number(p.pressure_psi),
          serviceClass: p.service_class,
          currentStage: Number(p.current_stage),
          activeBaselineId: p.active_baseline_id,
          activeBaselineName: p.active_baseline_name || null,
          linkedGroups: Array.isArray(p.linked_groups_json) ? p.linked_groups_json : [],
          description: p.description,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
        }))
      );
    } catch (err) {
      console.error('[Projects] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar projetos.' });
    }
  });

  app.post(
    '/api/v1/projects',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'COMERCIAL_VENDAS', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO']),
    async (req: AuthedRequest, res) => {
      const {
        code,
        name,
        clientName,
        salesOwner,
        commercialValue,
        currency,
        contractedDeadline,
        contractDurationYears,
        field,
        wellName,
        operator,
        waterDepthM,
        pressurePsi,
        serviceClass,
        description,
      } = (req.body || {}) as Record<string, unknown>;
      const cleanCode = String(code || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 32);
      const cleanName = String(name || '').trim().slice(0, 140);
      if (!cleanCode || !cleanName) {
        res.status(400).json({ error: 'Informe código e nome do projeto.' });
        return;
      }

      try {
        const id = makeId('prj');
        const prefixS3 = `projects/${cleanCode}/`;
        const cleanClient = String(clientName || operator || '').trim();
        const cleanSales = String(salesOwner || req.user!.name).trim();
        const cleanVal = Math.max(0, Number(commercialValue) || 0);
        const cleanCur = String(currency || 'BRL').trim().slice(0, 8);
        const cleanDeadline = String(contractedDeadline || '').trim().slice(0, 32);
        const cleanYears = Math.min(5, Math.max(1, Math.round(Number(contractDurationYears) || 1)));

        const created = await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO projects (
              id, code, name, client_name, sales_owner, commercial_value, currency,
              contracted_deadline, contract_duration_years, folder_prefix_s3, status_prazo,
              field, well_name, operator, water_depth_m, pressure_psi,
              service_class, current_stage, linked_groups_json, description, created_by
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'NO_PRAZO',$11,$12,$13,$14,$15,$16,1,'["ANP","N_INTERNA","JIP33","API_ISO"]'::jsonb,$17,$18)`,
            [
              id,
              cleanCode,
              cleanName,
              cleanClient,
              cleanSales,
              cleanVal,
              cleanCur,
              cleanDeadline,
              cleanYears,
              prefixS3,
              String(field || '').trim(),
              String(wellName || cleanName).trim(),
              cleanClient,
              Math.max(0, Number(waterDepthM) || 0),
              Math.max(0, Number(pressurePsi) || 0),
              String(serviceClass || '').trim(),
              String(description || '').trim(),
              req.user!.id,
            ]
          );

          await client.query(
            `INSERT INTO project_members (project_id, user_id, access_level) VALUES ($1,$2,'owner')`,
            [id, req.user!.id]
          );

          // Criação automática das 7 subpastas no PostgreSQL com prefixos S3
          for (const f of DEFAULT_PROJECT_FOLDERS) {
            await client.query(
              `INSERT INTO project_folder_nodes (
                id, project_id, folder_code, display_name, target_module, s3_prefix, sort_order, doc_count
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,0)
              ON CONFLICT (project_id, folder_code) DO NOTHING`,
              [makeId('pfd'), id, f.code, f.displayName, f.targetModule, `${prefixS3}${f.code}/`, f.sortOrder]
            );
          }

          for (const chk of DEFAULT_STAGE_CHECKS) {
            await client.query(
              `INSERT INTO stage_gate_checks (id, project_id, stage_number, label, owner_role, required, completed)
               VALUES ($1,$2,$3,$4,$5,TRUE,FALSE)`,
              [makeId('sgc'), id, chk.stageNumber, chk.label, chk.ownerRole]
            );
          }

          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'PROJETO_CRIADO',
              entityType: 'project',
              entityId: id,
              projectId: id,
              summary: `Pasta de projeto ${cleanCode} ("${cleanName}") criada com 7 subpastas S3 e 7 Stage-Gates ETO.`,
              after: { id, code: cleanCode, name: cleanName, prefixS3, clientName: cleanClient },
            },
            client
          );

          return { id, code: cleanCode, name: cleanName, folderPrefixS3: prefixS3 };
        });

        res.status(201).json(created);
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr?.code === '23505') {
          res.status(409).json({ error: `Já existe um projeto cadastrado com o código "${cleanCode}".` });
          return;
        }
        console.error('[Projects] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao criar projeto.' });
      }
    }
  );

  // === 7 SUBPASTAS DO PROJETO ("PASTA = PROJETO") ===
  app.get('/api/v1/projects/:id/folders', requireAuth, requireProjectAccess('id'), async (req, res) => {
    try {
      const existing = await query(
        `SELECT id, project_id as "projectId", folder_code as "folderCode",
                display_name as "displayName", target_module as "targetModule",
                s3_prefix as "s3Prefix", sort_order as "sortOrder",
                (SELECT COUNT(*)::int FROM documents d WHERE d.project_id = $1 AND d.project_folder_code = pfn.folder_code) as "docCount",
                created_at as "createdAt"
         FROM project_folder_nodes pfn
         WHERE project_id = $1
         ORDER BY sort_order ASC`,
        [req.params.id]
      );
      if (existing.rows.length > 0) {
        res.json(existing.rows);
        return;
      }
      // Garante retrocompatibilidade para projetos criados antes da migration 002
      const projRes = await query<{ code: string; folder_prefix_s3: string }>(
        `SELECT code, folder_prefix_s3 FROM projects WHERE id = $1 LIMIT 1`,
        [req.params.id]
      );
      if (projRes.rows.length === 0) {
        res.status(404).json({ error: 'Projeto não encontrado.' });
        return;
      }
      const prefix = projRes.rows[0].folder_prefix_s3 || `projects/${projRes.rows[0].code}/`;
      for (const f of DEFAULT_PROJECT_FOLDERS) {
        await query(
          `INSERT INTO project_folder_nodes (
            id, project_id, folder_code, display_name, target_module, s3_prefix, sort_order, doc_count
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,0)
          ON CONFLICT (project_id, folder_code) DO NOTHING`,
          [makeId('pfd'), req.params.id, f.code, f.displayName, f.targetModule, `${prefix}${f.code}/`, f.sortOrder]
        );
      }
      const refreshed = await query(
        `SELECT id, project_id as "projectId", folder_code as "folderCode",
                display_name as "displayName", target_module as "targetModule",
                s3_prefix as "s3Prefix", sort_order as "sortOrder",
                0::int as "docCount", created_at as "createdAt"
         FROM project_folder_nodes WHERE project_id = $1 ORDER BY sort_order ASC`,
        [req.params.id]
      );
      res.json(refreshed.rows);
    } catch (err) {
      console.error('[ProjectFolders] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar subpastas do projeto.' });
    }
  });

  // === GATE 2 (CONFERÊNCIA COMERCIAL x TÉCNICA) & GATE 3 (BASELINE CONTRATUAL REV. 0) ===
  app.get('/api/v1/projects/:id/commercial-baselines', requireAuth, requireProjectAccess('id'), async (req, res) => {
    try {
      const rows = await query(
        `SELECT id, project_id as "projectId", gate_number as "gateNumber",
                version_label as "versionLabel", offered_value::float as "offeredValue",
                currency, negotiated_deadline as "negotiatedDeadline",
                contracted_deadline_days as "contractedDeadlineDays",
                promised_scope as "promisedScope",
                technical_scope_summary as "technicalScopeSummary",
                hidden_costs_json as "hiddenCosts",
                schedule_conflicts_json as "scheduleConflicts",
                proposal_qualifications_json as "proposalQualifications",
                is_frozen as "isFrozen", snapshot_hash as "snapshotHash",
                signed_by as "signedBy", signed_role as "signedRole", signed_at as "signedAt",
                created_by as "createdBy", created_at as "createdAt", updated_at as "updatedAt"
         FROM commercial_baselines
         WHERE project_id = $1
         ORDER BY gate_number DESC, created_at DESC`,
        [req.params.id]
      );
      res.json(rows.rows);
    } catch (err) {
      console.error('[CommercialBaseline] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar conferências comerciais.' });
    }
  });

  app.post(
    '/api/v1/projects/:id/commercial-baselines',
    requireAuth,
    requireProjectAccess('id', ['owner', 'editor']),
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'COMERCIAL_VENDAS', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO']),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const offeredValue = Math.max(0, Number(body.offeredValue) || 0);
        const currency = String(body.currency || 'BRL').slice(0, 8);
        const negotiatedDeadline = String(body.negotiatedDeadline || '').trim().slice(0, 40);
        const contractedDeadlineDays = Math.max(0, Math.round(Number(body.contractedDeadlineDays) || 0));
        const promisedScope = String(body.promisedScope || '').trim().slice(0, 8000);
        const technicalScopeSummary = String(body.technicalScopeSummary || '').trim().slice(0, 8000);

        const toArr = (v: unknown): string[] =>
          Array.isArray(v)
            ? v.map((x) => String(x).trim()).filter(Boolean)
            : String(v || '')
                .split(/\r?\n/)
                .map((x) => x.trim())
                .filter(Boolean);

        const hiddenCosts = toArr(body.hiddenCosts);
        const scheduleConflicts = toArr(body.scheduleConflicts);
        const proposalQualifications = toArr(body.proposalQualifications);

        // Cruzamento automático básico Escopo x Prazo x Valor quando não informado manualmente
        const lowerScope = `${promisedScope} ${technicalScopeSummary}`.toLowerCase();
        if (hiddenCosts.length === 0) {
          if (/(nace|sour|h2s|inconel|clad|overlay)/.test(lowerScope)) {
            hiddenCosts.push('Especificação exige liga especial / serviço ácido (sour service) — confirmar adicional de material e qualificação.');
          }
          if (/(radiografia|ultrassom|end|pmi|ferrita|3\.2|dnv)/.test(lowerScope)) {
            hiddenCosts.push('Ensaios não destrutivos / certificação EN 10204 3.2 detectados — validar custo de terceirização e inspetoria.');
          }
          if (/(pintura|norsok|jato|sa 2\.5|epoxi|epoxy)/.test(lowerScope)) {
            hiddenCosts.push('Requisito de pintura especial identificado — conferir espessura seca (DFT) e ensaios de aderência.');
          }
        }
        if (scheduleConflicts.length === 0 && contractedDeadlineDays > 0 && contractedDeadlineDays < 60 && /(forjado|importad|3\.2|inconel)/.test(lowerScope)) {
          scheduleConflicts.push(`Prazo negociado (${contractedDeadlineDays} dias) potencialmente incompatível com lead time de forjados/ligas especiais.`);
        }

        const id = makeId('cbl');
        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO commercial_baselines (
              id, project_id, gate_number, version_label, offered_value, currency,
              negotiated_deadline, contracted_deadline_days, promised_scope, technical_scope_summary,
              hidden_costs_json, schedule_conflicts_json, proposal_qualifications_json,
              is_frozen, created_by
            ) VALUES ($1,$2,2,'Gate 2 · Pré-Venda',$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,FALSE,$12)`,
            [
              id,
              req.params.id,
              offeredValue,
              currency,
              negotiatedDeadline,
              contractedDeadlineDays,
              promisedScope,
              technicalScopeSummary,
              JSON.stringify(hiddenCosts),
              JSON.stringify(scheduleConflicts),
              JSON.stringify(proposalQualifications),
              req.user!.name,
            ]
          );
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'GATE2_CONFERENCIA_REGISTRADA',
              entityType: 'commercial_baseline',
              entityId: id,
              projectId: req.params.id,
              summary: `Conferência Comercial x Técnica (Gate 2) registrada: ${currency} ${offeredValue.toFixed(2)}, ${contractedDeadlineDays} dias, ${hiddenCosts.length} alerta(s) de custo oculto.`,
            },
            client
          );
        });

        res.status(201).json({
          id,
          hiddenCosts,
          scheduleConflicts,
          proposalQualifications,
        });
      } catch (err) {
        console.error('[CommercialBaseline] Erro Gate 2:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao salvar conferência Comercial x Técnica.' });
      }
    }
  );

  app.post(
    '/api/v1/projects/:id/commercial-baselines/freeze',
    requireAuth,
    requireProjectAccess('id'),
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR']),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const offeredValue = Math.max(0, Number(body.offeredValue) || 0);
        const currency = String(body.currency || 'BRL').slice(0, 8);
        const negotiatedDeadline = String(body.negotiatedDeadline || '').trim();
        const contractedDeadlineDays = Math.max(0, Math.round(Number(body.contractedDeadlineDays) || 0));
        const promisedScope = String(body.promisedScope || '').trim();
        const technicalScopeSummary = String(body.technicalScopeSummary || '').trim();

        const now = new Date().toISOString();
        const snapshotHash = sha256(
          JSON.stringify({
            projectId: req.params.id,
            gate: 3,
            versionLabel: 'Baseline Rev. 0',
            offeredValue,
            currency,
            negotiatedDeadline,
            contractedDeadlineDays,
            promisedScope,
            technicalScopeSummary,
            signedBy: req.user!.name,
            signedRole: req.user!.role,
            signedAt: now,
          })
        );

        const id = makeId('cbl');
        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO commercial_baselines (
              id, project_id, gate_number, version_label, offered_value, currency,
              negotiated_deadline, contracted_deadline_days, promised_scope, technical_scope_summary,
              is_frozen, snapshot_hash, signed_by, signed_role, signed_at, created_by
            ) VALUES ($1,$2,3,'Baseline Contratual Rev. 0',$3,$4,$5,$6,$7,$8,TRUE,$9,$10,$11,$12,$10)`,
            [
              id,
              req.params.id,
              offeredValue,
              currency,
              negotiatedDeadline,
              contractedDeadlineDays,
              promisedScope,
              technicalScopeSummary,
              snapshotHash,
              req.user!.name,
              req.user!.role,
              now,
            ]
          );
          await client.query(
            `UPDATE projects
             SET commercial_value = $1, currency = $2, contracted_deadline = $3,
                 current_stage = GREATEST(current_stage, 3), updated_at = NOW()
             WHERE id = $4`,
            [offeredValue, currency, negotiatedDeadline, req.params.id]
          );
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'GATE3_BASELINE_REV0_CONGELADA',
              entityType: 'commercial_baseline',
              entityId: id,
              projectId: req.params.id,
              summary: `Baseline Contratual Rev. 0 congelada e assinada (SHA-256: ${snapshotHash.slice(0, 16)}…).`,
              after: { id, offeredValue, currency, negotiatedDeadline, snapshotHash },
            },
            client
          );
        });

        res.status(201).json({
          id,
          versionLabel: 'Baseline Contratual Rev. 0',
          snapshotHash,
          signedBy: req.user!.name,
          signedRole: req.user!.role,
          signedAt: now,
        });
      } catch (err) {
        console.error('[CommercialBaseline] Erro Gate 3:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao congelar Baseline Contratual Rev. 0.' });
      }
    }
  );

  app.post(
    '/api/v1/projects/:id/members',
    requireAuth,
    requireProjectAccess('id', ['owner']),
    async (req: AuthedRequest, res) => {
      const { userId, accessLevel } = (req.body || {}) as {
        userId?: string;
        accessLevel?: 'owner' | 'editor' | 'viewer';
      };
      if (!userId || !['owner', 'editor', 'viewer'].includes(String(accessLevel))) {
        res.status(400).json({ error: 'Informe userId e accessLevel válidos (owner, editor, viewer).' });
        return;
      }
      try {
        await query(
          `INSERT INTO project_members (project_id, user_id, access_level)
           VALUES ($1,$2,$3)
           ON CONFLICT (project_id, user_id) DO UPDATE SET access_level = EXCLUDED.access_level`,
          [req.params.id, userId, accessLevel]
        );
        res.json({ ok: true });
      } catch (err) {
        console.error('[Members] Erro:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao vincular membro ao projeto.' });
      }
    }
  );

  app.get('/api/v1/projects/:id/bom', requireAuth, requireProjectAccess('id'), async (req, res) => {
    try {
      const result = await query(
        `SELECT id, project_id as "projectId", parent_id as "parentId", code, name, discipline,
                criticality, supplier, material_class as "materialClass",
                pressure_rating_psi as "pressureRatingPsi", status
         FROM bom_equipment
         WHERE project_id = $1
         ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END, code ASC`,
        [req.params.id]
      );
      res.json(result.rows);
    } catch (err) {
      console.error('[BOM] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar BOM.' });
    }
  });

  app.post(
    '/api/v1/projects/:id/bom',
    requireAuth,
    requireProjectAccess('id', ['owner', 'editor']),
    async (req: AuthedRequest, res) => {
      const { code, name, discipline, criticality, supplier, materialClass, pressureRatingPsi, parentId } =
        (req.body || {}) as Record<string, unknown>;
      const cleanCode = String(code || '').trim().toUpperCase().slice(0, 40);
      const cleanName = String(name || '').trim().slice(0, 140);
      if (!cleanCode || !cleanName) {
        res.status(400).json({ error: 'Informe código e nome do equipamento BOM.' });
        return;
      }
      try {
        const id = makeId('bom');
        await query(
          `INSERT INTO bom_equipment (
            id, project_id, parent_id, code, name, discipline, criticality,
            supplier, material_class, pressure_rating_psi, status
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Em Projeto')`,
          [
            id,
            req.params.id,
            parentId || null,
            cleanCode,
            cleanName,
            String(discipline || 'Submarino'),
            String(criticality || 'Médio'),
            String(supplier || ''),
            String(materialClass || ''),
            Math.max(0, Number(pressureRatingPsi) || 0),
          ]
        );
        res.status(201).json({ id, projectId: req.params.id, code: cleanCode, name: cleanName });
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr?.code === '23505') {
          res.status(409).json({ error: `Equipamento "${cleanCode}" já existe neste projeto.` });
          return;
        }
        console.error('[BOM] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao cadastrar equipamento BOM.' });
      }
    }
  );

  // === REQUISITOS (CRUD + IMPORTAÇÃO TRANSACIONAL EXCEL/WORD) ===
  app.get('/api/v1/projects/:id/requirements', requireAuth, requireProjectAccess('id'), async (req, res) => {
    try {
      const result = await query(
        `SELECT r.id, r.project_id as "projectId", r.equipment_id as "equipmentId", e.code as "equipmentCode",
                r.code, r.title, r.text, r.category, r.obligation, r.status,
                r.quality_score::float as "qualityScore",
                r.source_clause_id as "sourceClauseId", r.source_doc_code as "sourceDocCode",
                r.source_doc_version as "sourceDocVersion", r.source_clause_number as "sourceClauseNumber",
                r.supplier_claim as "supplierClaim", r.verification_method as "verificationMethod",
                r.suspect_link as "suspectLink", r.suspect_reason as "suspectReason",
                r.owner, r.updated_at as "updatedAt",
                (SELECT COUNT(*)::int FROM requirement_evidence ev WHERE ev.requirement_id = r.id) as "evidenceCount",
                (SELECT COUNT(*)::int FROM mocs m WHERE m.requirement_id = r.id) as "mocCount"
         FROM requirements r
         LEFT JOIN bom_equipment e ON e.id = r.equipment_id
         WHERE r.project_id = $1
         ORDER BY r.code ASC`,
        [req.params.id]
      );
      res.json(result.rows);
    } catch (err) {
      console.error('[Requirements] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar requisitos.' });
    }
  });

  app.post(
    '/api/v1/projects/:id/requirements',
    requireAuth,
    requireProjectAccess('id', ['owner', 'editor']),
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO']),
    async (req: AuthedRequest, res) => {
      const { code, title, text, category, equipmentId, sourceDocCode, sourceDocVersion, sourceClauseNumber, verificationMethod, owner } =
        (req.body || {}) as Record<string, string | undefined>;
      if (!title || !text) {
        res.status(400).json({ error: 'Informe título e texto do requisito.' });
        return;
      }
      try {
        const result = await withTransaction(async (client) => {
          const cntRes = await client.query<{ cnt: string }>(
            `SELECT COUNT(*)::text as cnt FROM requirements WHERE project_id = $1`,
            [req.params.id]
          );
          const reqCode = (code || `REQ-${String(Number(cntRes.rows[0]?.cnt || 0) + 1).padStart(3, '0')}`)
            .toUpperCase()
            .slice(0, 48);
          const id = makeId('req');
          const quality = evaluateRequirementQuality(text);

          await client.query(
            `INSERT INTO requirements (
              id, project_id, equipment_id, code, title, text, category, obligation, status,
              quality_score, source_doc_code, source_doc_version, source_clause_number,
              supplier_claim, verification_method, suspect_link, owner
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,'mandatoria','CONFORME',$8,$9,$10,$11,'',$12,FALSE,$13)`,
            [
              id,
              req.params.id,
              equipmentId || null,
              reqCode,
              title.trim(),
              text.trim(),
              category || 'Geral',
              quality.score,
              sourceDocCode || null,
              sourceDocVersion || null,
              sourceClauseNumber || null,
              verificationMethod || 'FAT',
              owner || req.user!.name,
            ]
          );
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'REQUISITO_CRIADO',
              entityType: 'requirement',
              entityId: id,
              projectId: req.params.id,
              summary: `Requisito ${reqCode} ("${title.trim()}") criado com Score QV ${quality.score}/5.`,
              after: { id, code: reqCode, title: title.trim(), qualityScore: quality.score },
            },
            client
          );
          return { id, code: reqCode, qualityScore: quality.score };
        });

        res.status(201).json(result);
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr?.code === '23505') {
          res.status(409).json({ error: 'Já existe um requisito com esse código neste projeto.' });
          return;
        }
        console.error('[Requirements] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao criar requisito.' });
      }
    }
  );

  // === IMPORTADOR TRANSACIONAL REAL (EXCEL / WORD -> POSTGRESQL) ===
  app.post(
    '/api/v1/projects/:id/import-requirements',
    requireAuth,
    requireProjectAccess('id', ['owner', 'editor']),
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO']),
    async (req: AuthedRequest, res) => {
      const { fileName, equipmentId, baselineId, items } = (req.body || {}) as {
        fileName?: string;
        equipmentId?: string | null;
        baselineId?: string | null;
        items?: Array<{
          code?: string;
          title?: string;
          text?: string;
          category?: string;
          sourceDocCode?: string | null;
          sourceDocVersion?: string | null;
          sourceClauseNumber?: string | null;
          verificationMethod?: string;
          obligation?: string;
          status?: string;
        }>;
      };

      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'Nenhum item válido foi enviado para importação.' });
        return;
      }
      if (items.length > 500) {
        res.status(400).json({ error: 'Limite máximo de 500 requisitos por importação.' });
        return;
      }

      try {
        const summary = await withTransaction(async (client) => {
          const projRes = await client.query<{ id: string; code: string }>(
            `SELECT id, code FROM projects WHERE id = $1 LIMIT 1`,
            [req.params.id]
          );
          if (projRes.rows.length === 0) {
            throw Object.assign(new Error('Projeto não encontrado.'), { statusCode: 404 });
          }

          if (equipmentId) {
            const eqRes = await client.query(
              `SELECT id FROM bom_equipment WHERE id = $1 AND project_id = $2 LIMIT 1`,
              [equipmentId, req.params.id]
            );
            if (eqRes.rows.length === 0) {
              throw Object.assign(new Error('Componente BOM selecionado não pertence a este projeto.'), {
                statusCode: 400,
              });
            }
          }

          if (baselineId) {
            const blRes = await client.query(
              `SELECT id FROM baselines WHERE id = $1 AND project_id = $2 LIMIT 1`,
              [baselineId, req.params.id]
            );
            if (blRes.rows.length === 0) {
              throw Object.assign(new Error('Baseline selecionada não pertence a este projeto.'), {
                statusCode: 400,
              });
            }
          }

          const existingCodesRes = await client.query<{ code: string }>(
            `SELECT upper(code) as code FROM requirements WHERE project_id = $1`,
            [req.params.id]
          );
          const existingCodes = new Set(existingCodesRes.rows.map((r) => r.code));
          let autoSeq = existingCodes.size;

          const insertedIds: string[] = [];
          const skippedDuplicates: string[] = [];

          for (const raw of items) {
            const cleanTitle = String(raw.title || '').trim().slice(0, 180);
            const cleanText = String(raw.text || cleanTitle).trim().slice(0, 8000);
            if (!cleanTitle || !cleanText) {
              continue;
            }

            let reqCode = String(raw.code || '')
              .trim()
              .toUpperCase()
              .replace(/[^A-Z0-9._-]+/g, '-')
              .slice(0, 48);
            if (!reqCode) {
              autoSeq += 1;
              reqCode = `IMP-${String(autoSeq).padStart(3, '0')}`;
              while (existingCodes.has(reqCode)) {
                autoSeq += 1;
                reqCode = `IMP-${String(autoSeq).padStart(3, '0')}`;
              }
            }

            if (existingCodes.has(reqCode)) {
              skippedDuplicates.push(reqCode);
              continue;
            }

            const id = makeId('req');
            const quality = evaluateRequirementQuality(cleanText);
            const safeStatus = raw.status && VALID_COMPLIANCE_STATUSES.includes(raw.status) ? raw.status : 'CONFORME';
            const safeObl =
              raw.obligation && ['mandatoria', 'recomendacao', 'informativa'].includes(raw.obligation)
                ? raw.obligation
                : 'mandatoria';

            await client.query(
              `INSERT INTO requirements (
                id, project_id, equipment_id, code, title, text, category, obligation, status,
                quality_score, source_doc_code, source_doc_version, source_clause_number,
                supplier_claim, verification_method, suspect_link, owner
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'',$14,FALSE,$15)`,
              [
                id,
                req.params.id,
                equipmentId || null,
                reqCode,
                cleanTitle,
                cleanText,
                String(raw.category || 'Importado').slice(0, 60),
                safeObl,
                safeStatus,
                quality.score,
                raw.sourceDocCode ? String(raw.sourceDocCode).slice(0, 60) : null,
                raw.sourceDocVersion ? String(raw.sourceDocVersion).slice(0, 30) : null,
                raw.sourceClauseNumber ? String(raw.sourceClauseNumber).slice(0, 30) : null,
                String(raw.verificationMethod || 'Certificado').slice(0, 40),
                req.user!.name,
              ]
            );

            existingCodes.add(reqCode);
            insertedIds.push(id);
          }

          if (baselineId && insertedIds.length > 0) {
            const allReqsRes = await client.query(
              `SELECT code, title, text, status, source_doc_version as "sourceDocVersion"
               FROM requirements WHERE project_id = $1 ORDER BY code ASC`,
              [req.params.id]
            );
            await client.query(
              `UPDATE baselines SET requirement_count = $1, snapshot_json = $2::jsonb WHERE id = $3`,
              [allReqsRes.rows.length, JSON.stringify(allReqsRes.rows), baselineId]
            );
          }

          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'IMPORTACAO_TRANSACIONAL_CONCLUIDA',
              entityType: 'project',
              entityId: req.params.id,
              projectId: req.params.id,
              summary: `Importação "${fileName || 'planilha'}": ${insertedIds.length} requisito(s) gravado(s) no PostgreSQL (${skippedDuplicates.length} duplicado(s) ignorado(s)).`,
              after: {
                fileName: fileName || null,
                equipmentId: equipmentId || null,
                baselineId: baselineId || null,
                insertedIds,
                skippedDuplicates,
              },
            },
            client
          );

          return {
            projectId: req.params.id,
            equipmentId: equipmentId || null,
            baselineId: baselineId || null,
            insertedCount: insertedIds.length,
            insertedIds,
            skippedDuplicates,
          };
        });

        res.status(201).json(summary);
      } catch (err) {
        const typed = err as Error & { statusCode?: number };
        console.error('[ImportTx] Rollback executado:', typed.message);
        res.status(typed.statusCode || 500).json({ error: typed.message || 'Falha transacional na importação.' });
      }
    }
  );

  app.patch(
    '/api/v1/requirements/:id',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO']),
    async (req: AuthedRequest, res) => {
      try {
        const check = await query(`SELECT * FROM requirements WHERE id = $1 LIMIT 1`, [req.params.id]);
        const existing = check.rows[0];
        if (!existing) {
          res.status(404).json({ error: 'Requisito não encontrado.' });
          return;
        }
        const allowed = await verifyProjectIdAccess(req.user!, String(existing.project_id));
        if (!allowed) {
          res.status(403).json({ error: 'Sem permissão para alterar requisitos deste projeto.' });
          return;
        }

        const body = (req.body || {}) as Record<string, unknown>;
        const nextTitle = typeof body.title === 'string' ? body.title.trim() : String(existing.title);
        const nextText = typeof body.text === 'string' ? body.text.trim() : String(existing.text);
        const nextStatus =
          typeof body.status === 'string' && VALID_COMPLIANCE_STATUSES.includes(body.status)
            ? body.status
            : String(existing.status);
        const nextSupplierClaim =
          typeof body.supplierClaim === 'string' ? body.supplierClaim : String(existing.supplier_claim);
        const nextVerification =
          typeof body.verificationMethod === 'string' ? body.verificationMethod : String(existing.verification_method);
        const nextSuspect =
          typeof body.suspectLink === 'boolean' ? body.suspectLink : Boolean(existing.suspect_link);
        const nextSuspectReason =
          typeof body.suspectLink === 'boolean' && !body.suspectLink
            ? null
            : existing.suspect_reason
            ? String(existing.suspect_reason)
            : null;

        const quality = evaluateRequirementQuality(nextText);
        const now = new Date().toISOString();

        await withTransaction(async (client) => {
          await client.query(
            `UPDATE requirements
             SET title = $1, text = $2, status = $3, quality_score = $4, supplier_claim = $5,
                 verification_method = $6, suspect_link = $7, suspect_reason = $8, updated_at = $9
             WHERE id = $10`,
            [
              nextTitle,
              nextText,
              nextStatus,
              quality.score,
              nextSupplierClaim,
              nextVerification,
              nextSuspect,
              nextSuspectReason,
              now,
              req.params.id,
            ]
          );
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'REQUISITO_ATUALIZADO',
              entityType: 'requirement',
              entityId: req.params.id,
              projectId: String(existing.project_id),
              summary: `Requisito ${existing.code} atualizado (status: ${existing.status} → ${nextStatus}).`,
              before: { status: existing.status, title: existing.title, text: existing.text },
              after: { status: nextStatus, title: nextTitle, text: nextText },
            },
            client
          );
        });

        res.json({
          id: req.params.id,
          status: nextStatus,
          qualityScore: quality.score,
          suspectLink: nextSuspect,
          updatedAt: now,
        });
      } catch (err) {
        console.error('[Requirements] Erro ao atualizar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao atualizar requisito.' });
      }
    }
  );

  app.get('/api/v1/requirements/:id/evidence', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rCheck = await query<{ project_id: string }>(`SELECT project_id FROM requirements WHERE id = $1 LIMIT 1`, [
        req.params.id,
      ]);
      if (rCheck.rows.length === 0) {
        res.status(404).json({ error: 'Requisito não encontrado.' });
        return;
      }
      const allowed = await verifyProjectIdAccess(req.user!, rCheck.rows[0].project_id);
      if (!allowed) {
        res.status(403).json({ error: 'Sem permissão para consultar evidências deste requisito.' });
        return;
      }
      const rows = await query(
        `SELECT id, requirement_id as "requirementId", type, title, file_name as "fileName",
                submitted_by as "submittedBy", status, notes, submitted_at as "submittedAt"
         FROM requirement_evidence WHERE requirement_id = $1 ORDER BY submitted_at DESC`,
        [req.params.id]
      );
      res.json(rows.rows);
    } catch (err) {
      console.error('[Evidence] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar evidências.' });
    }
  });

  app.post('/api/v1/requirements/:id/evidence', requireAuth, async (req: AuthedRequest, res) => {
    const { type, title, fileName, notes } = (req.body || {}) as Record<string, string | undefined>;
    if (!title?.trim()) {
      res.status(400).json({ error: 'Informe o título da evidência/laudo.' });
      return;
    }
    try {
      const rCheck = await query<{ project_id: string }>(`SELECT project_id FROM requirements WHERE id = $1 LIMIT 1`, [
        req.params.id,
      ]);
      if (rCheck.rows.length === 0) {
        res.status(404).json({ error: 'Requisito não encontrado.' });
        return;
      }
      const allowed = await verifyProjectIdAccess(req.user!, rCheck.rows[0].project_id);
      if (!allowed) {
        res.status(403).json({ error: 'Sem permissão para submeter evidências neste projeto.' });
        return;
      }
      const id = makeId('ev');
      const now = new Date().toISOString();
      await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO requirement_evidence (id, requirement_id, type, title, file_name, submitted_by, status, notes, submitted_at)
           VALUES ($1,$2,$3,$4,$5,$6,'Em Revisão',$7,$8)`,
          [id, req.params.id, type || 'FAT', title.trim(), fileName || `${type || 'evidencia'}.pdf`, req.user!.name, notes || '', now]
        );
        await recordAuditLog(
          {
            actorId: req.user!.id,
            actorName: req.user!.name,
            actorRole: req.user!.role,
            action: 'EVIDENCIA_SUBMETIDA',
            entityType: 'evidence',
            entityId: id,
            projectId: rCheck.rows[0].project_id,
            summary: `Evidência "${title.trim()}" (${type || 'FAT'}) vinculada ao requisito ${req.params.id}.`,
          },
          client
        );
      });
      res.status(201).json({ id, requirementId: req.params.id, title: title.trim(), type: type || 'FAT', submittedAt: now });
    } catch (err) {
      console.error('[Evidence] Erro ao criar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao registrar evidência.' });
    }
  });

  // === BASELINES ===
  app.get('/api/v1/projects/:id/baselines', requireAuth, requireProjectAccess('id'), async (req, res) => {
    try {
      const rows = await query(
        `SELECT id, project_id as "projectId", name, description, created_by as "createdBy",
                created_at as "createdAt", requirement_count as "requirementCount"
         FROM baselines WHERE project_id = $1 ORDER BY created_at DESC`,
        [req.params.id]
      );
      res.json(rows.rows);
    } catch (err) {
      console.error('[Baselines] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar baselines.' });
    }
  });

  app.post(
    '/api/v1/projects/:id/baselines',
    requireAuth,
    requireProjectAccess('id', ['owner', 'editor']),
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO']),
    async (req: AuthedRequest, res) => {
      const { name, description } = (req.body || {}) as { name?: string; description?: string };
      if (!name?.trim()) {
        res.status(400).json({ error: 'Informe o nome da nova Baseline.' });
        return;
      }
      try {
        const result = await withTransaction(async (client) => {
          const reqs = await client.query(
            `SELECT code, title, text, status, source_doc_version as "sourceDocVersion"
             FROM requirements WHERE project_id = $1 ORDER BY code ASC`,
            [req.params.id]
          );
          const id = makeId('bl');
          const now = new Date().toISOString();
          await client.query(
            `INSERT INTO baselines (id, project_id, name, description, created_by, created_at, requirement_count, snapshot_json)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
            [id, req.params.id, name.trim(), String(description || ''), req.user!.name, now, reqs.rows.length, JSON.stringify(reqs.rows)]
          );
          await client.query(`UPDATE projects SET active_baseline_id = $1, updated_at = $2 WHERE id = $3`, [
            id,
            now,
            req.params.id,
          ]);
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'BASELINE_CONGELADA',
              entityType: 'baseline',
              entityId: id,
              projectId: req.params.id,
              summary: `Nova Baseline "${name.trim()}" congelada com ${reqs.rows.length} requisitos.`,
            },
            client
          );
          return { id, name: name.trim(), requirementCount: reqs.rows.length, createdAt: now };
        });
        res.status(201).json(result);
      } catch (err) {
        console.error('[Baselines] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao congelar baseline.' });
      }
    }
  );

  app.get('/api/v1/baselines/compare', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const leftId = String(req.query.leftId || '');
      const rightId = String(req.query.rightId || '');
      const [leftRes, rightRes] = await Promise.all([
        query<{ id: string; project_id: string; name: string; snapshot_json: Array<{ code: string; title: string; text: string; status: string }> }>(
          `SELECT id, project_id, name, snapshot_json FROM baselines WHERE id = $1 LIMIT 1`,
          [leftId]
        ),
        query<{ id: string; project_id: string; name: string; snapshot_json: Array<{ code: string; title: string; text: string; status: string }> }>(
          `SELECT id, project_id, name, snapshot_json FROM baselines WHERE id = $1 LIMIT 1`,
          [rightId]
        ),
      ]);
      const left = leftRes.rows[0];
      const right = rightRes.rows[0];
      if (!left || !right) {
        res.status(404).json({ error: 'Baselines não encontradas.' });
        return;
      }
      const [okL, okR] = await Promise.all([
        verifyProjectIdAccess(req.user!, left.project_id),
        verifyProjectIdAccess(req.user!, right.project_id),
      ]);
      if (!okL || !okR) {
        res.status(403).json({ error: 'Sem permissão para comparar estas baselines.' });
        return;
      }

      const leftArr = Array.isArray(left.snapshot_json) ? left.snapshot_json : [];
      const rightArr = Array.isArray(right.snapshot_json) ? right.snapshot_json : [];
      const leftMap = new Map(leftArr.map((r) => [r.code, r]));
      const rightMap = new Map(rightArr.map((r) => [r.code, r]));
      const diffs: BaselineDiffRow[] = [];

      for (const [code, rItem] of rightMap.entries()) {
        const lItem = leftMap.get(code);
        if (!lItem) {
          diffs.push({ code, title: rItem.title, changeType: 'adicionado', afterText: rItem.text, afterStatus: rItem.status });
        } else if (lItem.text !== rItem.text || lItem.status !== rItem.status) {
          diffs.push({
            code,
            title: rItem.title,
            changeType: 'alterado',
            beforeText: lItem.text,
            afterText: rItem.text,
            beforeStatus: lItem.status,
            afterStatus: rItem.status,
          });
        }
      }
      for (const [code, lItem] of leftMap.entries()) {
        if (!rightMap.has(code)) {
          diffs.push({ code, title: lItem.title, changeType: 'removido', beforeText: lItem.text, beforeStatus: lItem.status });
        }
      }

      res.json({ leftName: left.name, rightName: right.name, diffs });
    } catch (err) {
      console.error('[Baselines] Compare erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao comparar baselines.' });
    }
  });

  // === STAGE-GATES (7 FASES) ===
  app.get('/api/v1/projects/:id/stage-gates', requireAuth, requireProjectAccess('id'), async (req, res) => {
    try {
      const [projRes, checksRes, reqStatsRes, openMocsRes] = await Promise.all([
        query<{ current_stage: number }>(`SELECT current_stage FROM projects WHERE id = $1 LIMIT 1`, [req.params.id]),
        query<{
          id: string;
          projectId: string;
          stageNumber: number;
          label: string;
          ownerRole: string;
          required: boolean;
          completed: boolean;
          evidenceNote: string;
          updatedAt: string;
        }>(
          `SELECT id, project_id as "projectId", stage_number as "stageNumber", label, owner_role as "ownerRole",
                  required, completed, evidence_note as "evidenceNote", updated_at as "updatedAt"
           FROM stage_gate_checks WHERE project_id = $1 ORDER BY stage_number ASC, id ASC`,
          [req.params.id]
        ),
        query<{ status: string; cnt: string }>(
          `SELECT status, COUNT(*)::text as cnt FROM requirements WHERE project_id = $1 GROUP BY status`,
          [req.params.id]
        ),
        query<{ cnt: string }>(
          `SELECT COUNT(*)::text as cnt FROM mocs WHERE project_id = $1 AND status NOT IN ('Aprovado','Aprovado com Condições','Encerrado','Rejeitado')`,
          [req.params.id]
        ),
      ]);

      const proj = projRes.rows[0];
      if (!proj) {
        res.status(404).json({ error: 'Projeto não encontrado.' });
        return;
      }

      const stages = [1, 2, 3, 4, 5, 6, 7].map((num) => {
        const stageChecks = checksRes.rows.filter((c) => Number(c.stageNumber) === num);
        const completed = stageChecks.filter((c) => c.completed).length;
        return {
          stageNumber: num,
          name: STAGE_NAMES[num].name,
          shortName: STAGE_NAMES[num].shortName,
          totalChecks: stageChecks.length,
          completedChecks: completed,
          completionPct: stageChecks.length > 0 ? Math.round((completed / stageChecks.length) * 100) : 0,
          checks: stageChecks,
        };
      });

      const totalReqs = reqStatsRes.rows.reduce((s, r) => s + Number(r.cnt), 0);
      const conformingReqs = Number(reqStatsRes.rows.find((r) => r.status === 'CONFORME')?.cnt || 0);

      res.json({
        currentStage: Number(proj.current_stage),
        totalRequirements: totalReqs,
        conformingRequirements: conformingReqs,
        compliancePct: totalReqs > 0 ? Math.round((conformingReqs / totalReqs) * 100) : 0,
        openMocs: Number(openMocsRes.rows[0]?.cnt || 0),
        stages,
      });
    } catch (err) {
      console.error('[StageGates] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao carregar Stage-Gates.' });
    }
  });

  app.patch(
    '/api/v1/stage-gates/:checkId',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'COMERCIAL_VENDAS', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'SUPRIMENTOS', 'CDOC']),
    async (req: AuthedRequest, res) => {
      try {
        const { completed, evidenceNote } = (req.body || {}) as { completed?: boolean; evidenceNote?: string };
        const checkRes = await query(`SELECT * FROM stage_gate_checks WHERE id = $1 LIMIT 1`, [req.params.checkId]);
        const target = checkRes.rows[0];
        if (!target) {
          res.status(404).json({ error: 'Item de checklist não encontrado.' });
          return;
        }
        const allowed = await verifyProjectIdAccess(req.user!, String(target.project_id));
        if (!allowed) {
          res.status(403).json({ error: 'Sem permissão para alterar este checklist.' });
          return;
        }

        const nextComp = typeof completed === 'boolean' ? completed : Boolean(target.completed);
        const nextNote = typeof evidenceNote === 'string' ? evidenceNote : String(target.evidence_note);

        await withTransaction(async (client) => {
          await client.query(
            `UPDATE stage_gate_checks SET completed = $1, evidence_note = $2, updated_at = NOW() WHERE id = $3`,
            [nextComp, nextNote, req.params.checkId]
          );
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: nextComp ? 'GATE_CHECK_CONCLUIDO' : 'GATE_CHECK_REABERTO',
              entityType: 'stage_gate',
              entityId: req.params.checkId,
              projectId: String(target.project_id),
              summary: `Checklist Fase ${target.stage_number}: "${target.label}" marcado como ${nextComp ? 'concluído' : 'pendente'}.`,
            },
            client
          );
        });
        res.json({ id: req.params.checkId, completed: nextComp, evidenceNote: nextNote });
      } catch (err) {
        console.error('[StageGates] Erro ao atualizar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao atualizar item de checklist.' });
      }
    }
  );

  app.post(
    '/api/v1/projects/:id/stage',
    requireAuth,
    requireProjectAccess('id'),
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR']),
    async (req: AuthedRequest, res) => {
      const stage = Number((req.body || {}).stageNumber);
      if (!Number.isInteger(stage) || stage < 1 || stage > 7) {
        res.status(400).json({ error: 'Fase deve estar entre 1 e 7.' });
        return;
      }
      try {
        const before = await withTransaction(async (client) => {
          const cur = await client.query<{ current_stage: number }>(
            `SELECT current_stage FROM projects WHERE id = $1 LIMIT 1`,
            [req.params.id]
          );
          if (cur.rows.length === 0) return null;
          const prev = Number(cur.rows[0].current_stage);
          await client.query(`UPDATE projects SET current_stage = $1, updated_at = NOW() WHERE id = $2`, [
            stage,
            req.params.id,
          ]);
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'FASE_PROJETO_ALTERADA',
              entityType: 'project',
              entityId: req.params.id,
              projectId: req.params.id,
              summary: `Fase do projeto alterada: ${prev} → ${stage} (${STAGE_NAMES[stage].name}).`,
              before: { stage: prev },
              after: { stage },
            },
            client
          );
          return prev;
        });
        if (before === null) {
          res.status(404).json({ error: 'Projeto não encontrado.' });
          return;
        }
        res.json({ projectId: req.params.id, currentStage: stage });
      } catch (err) {
        console.error('[Projects] Stage erro:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao alterar fase do projeto.' });
      }
    }
  );

  // === DESVIOS, RNC E ADITIVOS (CONCESSAO_TECNICA / RNC_INTERNA_FORNECEDOR / ADITIVO_PRAZO_VALOR) ===
  app.get('/api/v1/projects/:id/mocs', requireAuth, requireProjectAccess('id'), async (req, res) => {
    try {
      const result = await query(
        `SELECT id, project_id as "projectId", record_type as "recordType",
                linked_diff_id as "linkedDiffId", impact_days as "impactDays",
                impact_value::float as "impactValue", currency, source_origin as "sourceOrigin",
                code, title, requirement_id as "requirementId",
                requirement_code as "requirementCode", norm_ref as "normRef", justification,
                mitigation_plan as "mitigationPlan", risk_level as "riskLevel", impact_cost as "impactCost",
                impact_schedule as "impactSchedule", status, requested_by as "requestedBy",
                created_at as "createdAt", updated_at as "updatedAt", approved_by as "approvedBy",
                approved_at as "approvedAt", signature_hash as "signatureHash", conditions
         FROM mocs WHERE project_id = $1 ORDER BY created_at DESC`,
        [req.params.id]
      );
      res.json(result.rows);
    } catch (err) {
      console.error('[MOC] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar registros de Desvios/RNC/Aditivos.' });
    }
  });

  app.post(
    '/api/v1/projects/:id/mocs',
    requireAuth,
    requireProjectAccess('id', ['owner', 'editor']),
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'COMERCIAL_VENDAS', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'SUPRIMENTOS']),
    async (req: AuthedRequest, res) => {
      const {
        title,
        recordType,
        linkedDiffId,
        impactDays,
        impactValue,
        currency,
        sourceOrigin,
        requirementId,
        normRef,
        justification,
        mitigationPlan,
        riskLevel,
        impactCost,
        impactSchedule,
      } = (req.body || {}) as Record<string, string | undefined>;
      if (!title?.trim() || !justification?.trim()) {
        res.status(400).json({ error: 'Informe título e justificativa técnica.' });
        return;
      }
      const validType = ['CONCESSAO_TECNICA', 'RNC_INTERNA_FORNECEDOR', 'ADITIVO_PRAZO_VALOR'].includes(
        String(recordType)
      )
        ? String(recordType)
        : 'CONCESSAO_TECNICA';
      const prefix =
        validType === 'RNC_INTERNA_FORNECEDOR'
          ? 'RNC'
          : validType === 'ADITIVO_PRAZO_VALOR'
          ? 'ADT'
          : 'MOC';

      try {
        const result = await withTransaction(async (client) => {
          const projRes = await client.query<{ code: string }>(`SELECT code FROM projects WHERE id = $1 LIMIT 1`, [
            req.params.id,
          ]);
          if (projRes.rows.length === 0) return null;

          const cntRes = await client.query<{ cnt: string }>(
            `SELECT COUNT(*)::text as cnt FROM mocs WHERE project_id = $1`,
            [req.params.id]
          );
          const code = `${prefix}-${projRes.rows[0].code}-${String(Number(cntRes.rows[0]?.cnt || 0) + 1).padStart(3, '0')}`;
          const id = makeId('moc');
          let reqCode: string | null = null;
          if (requirementId) {
            const rr = await client.query<{ code: string }>(
              `SELECT code FROM requirements WHERE id = $1 AND project_id = $2 LIMIT 1`,
              [requirementId, req.params.id]
            );
            reqCode = rr.rows[0]?.code || null;
          }
          const validRisk: RiskLevel = ['Baixo', 'Médio', 'Alto', 'Crítico'].includes(String(riskLevel))
            ? (riskLevel as RiskLevel)
            : 'Alto';
          const numDays = Math.round(Number(impactDays) || 0);
          const numVal = Number(impactValue) || 0;
          const cur = String(currency || 'BRL').slice(0, 8);

          await client.query(
            `INSERT INTO mocs (
              id, project_id, record_type, linked_diff_id, impact_days, impact_value, currency, source_origin,
              code, title, requirement_id, requirement_code, norm_ref,
              justification, mitigation_plan, risk_level, impact_cost, impact_schedule,
              status, requested_by
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'Aberto',$19)`,
            [
              id,
              req.params.id,
              validType,
              linkedDiffId || null,
              numDays,
              numVal,
              cur,
              String(sourceOrigin || ''),
              code,
              title.trim(),
              requirementId || null,
              reqCode,
              normRef || 'A definir',
              justification.trim(),
              mitigationPlan || 'A definir pela Engenharia de Projeto.',
              validRisk,
              impactCost || (numVal > 0 ? `${cur} ${numVal.toFixed(2)}` : 'A estimar'),
              impactSchedule || (numDays > 0 ? `+${numDays} dias` : 'A estimar'),
              req.user!.name,
            ]
          );

          if (linkedDiffId && validType === 'ADITIVO_PRAZO_VALOR') {
            await client.query(
              `UPDATE revision_impact_assessments SET linked_addendum_moc_id = $1 WHERE id = $2`,
              [id, linkedDiffId]
            );
          }

          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: `${prefix}_ABERTO`,
              entityType: 'moc',
              entityId: id,
              projectId: req.params.id,
              summary: `${validType} ${code} (${validRisk}) aberto: "${title.trim()}".`,
              after: { code, recordType: validType, riskLevel: validRisk, status: 'Aberto', linkedDiffId: linkedDiffId || null },
            },
            client
          );
          return { id, code, recordType: validType, status: 'Aberto', riskLevel: validRisk };
        });

        if (!result) {
          res.status(404).json({ error: 'Projeto não encontrado.' });
          return;
        }
        res.status(201).json(result);
      } catch (err) {
        console.error('[MOC] Erro ao criar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao registrar ocorrência.' });
      }
    }
  );

  app.patch(
    '/api/v1/mocs/:id/transition',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO']),
    async (req: AuthedRequest, res) => {
      const { status, conditions } = (req.body || {}) as { status?: MocStatus; conditions?: string };
      if (!status || !VALID_MOC_STATUSES.includes(status)) {
        res.status(400).json({ error: 'Status inválido.' });
        return;
      }
      if (['Aprovado', 'Aprovado com Condições', 'Rejeitado'].includes(status)) {
        if (!['SUPER_ADMIN', 'DIRETORIA_APROVADOR'].includes(req.user!.role)) {
          res.status(403).json({
            error: 'Apenas "DIRETORIA_APROVADOR" ou "SUPER_ADMIN" podem assinar aprovação/rejeição.',
          });
          return;
        }
      }

      try {
        const curRes = await query(`SELECT * FROM mocs WHERE id = $1 LIMIT 1`, [req.params.id]);
        const target = curRes.rows[0];
        if (!target) {
          res.status(404).json({ error: 'MOC não encontrado.' });
          return;
        }
        const allowed = await verifyProjectIdAccess(req.user!, String(target.project_id));
        if (!allowed) {
          res.status(403).json({ error: 'Sem permissão para transitar MOC deste projeto.' });
          return;
        }

        const now = new Date().toISOString();
        const isApproval = ['Aprovado', 'Aprovado com Condições', 'Rejeitado'].includes(status);
        const signatureHash = isApproval
          ? sha256(`${target.id}|${target.code}|${status}|${req.user!.name}|${req.user!.role}|${now}|${conditions || ''}`)
          : target.signature_hash
          ? String(target.signature_hash)
          : null;

        await withTransaction(async (client) => {
          await client.query(
            `UPDATE mocs
             SET status = $1, updated_at = $2, approved_by = $3, approved_at = $4,
                 signature_hash = $5, conditions = $6
             WHERE id = $7`,
            [
              status,
              now,
              isApproval ? req.user!.name : target.approved_by || null,
              isApproval ? now : target.approved_at || null,
              signatureHash,
              conditions ?? target.conditions ?? null,
              req.params.id,
            ]
          );
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: `MOC_${status.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`,
              entityType: 'moc',
              entityId: req.params.id,
              projectId: String(target.project_id),
              summary: `MOC ${target.code} transitado: ${target.status} → ${status}${signatureHash ? ` (SHA-256: ${signatureHash.slice(0, 12)}...)` : ''}.`,
              before: { status: target.status },
              after: { status, conditions: conditions || null, signatureHash },
            },
            client
          );
        });

        res.json({
          id: req.params.id,
          code: target.code,
          status,
          approvedBy: isApproval ? req.user!.name : target.approved_by,
          approvedAt: isApproval ? now : target.approved_at,
          signatureHash,
        });
      } catch (err) {
        console.error('[MOC] Erro transição:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao transitar MOC.' });
      }
    }
  );

  // === EXPORTADOR DE DATA BOOK / DOSSIÊ REGULATÓRIO ANP ===
  app.get('/api/v1/projects/:id/databook', requireAuth, requireProjectAccess('id'), async (req, res) => {
    try {
      const format = String(req.query.format || 'html').toLowerCase();
      const [projRes, reqsRes, mocsRes, bomRes] = await Promise.all([
        query(`SELECT * FROM projects WHERE id = $1 LIMIT 1`, [req.params.id]),
        query(`SELECT * FROM requirements WHERE project_id = $1 ORDER BY code ASC`, [req.params.id]),
        query(`SELECT * FROM mocs WHERE project_id = $1 ORDER BY created_at DESC`, [req.params.id]),
        query(`SELECT * FROM bom_equipment WHERE project_id = $1 ORDER BY code ASC`, [req.params.id]),
      ]);
      const proj = projRes.rows[0];
      if (!proj) {
        res.status(404).json({ error: 'Projeto não encontrado.' });
        return;
      }
      const reqs = reqsRes.rows;
      const mocs = mocsRes.rows;
      const bom = bomRes.rows;
      const generatedAt = new Date().toISOString();

      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="databook_${proj.code}.json"`);
        res.json({ generatedAt, project: proj, bom, requirements: reqs, mocs });
        return;
      }

      if (format === 'csv') {
        const header = ['Código', 'Título', 'Categoria', 'Norma', 'Versão', 'Cláusula', 'Status', 'Score QV', 'Método Verificação', 'Suspect Link', 'Alegação Fornecedor'];
        const lines = [header.map(csvCell).join(';')];
        for (const r of reqs) {
          lines.push(
            [
              r.code,
              r.title,
              r.category,
              r.source_doc_code,
              r.source_doc_version,
              r.source_clause_number,
              r.status,
              r.quality_score,
              r.verification_method,
              r.suspect_link ? 'Sim' : 'Não',
              r.supplier_claim,
            ]
              .map(csvCell)
              .join(';')
          );
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="matriz_conformidade_${proj.code}.csv"`);
        res.send(`\uFEFF${lines.join('\r\n')}`);
        return;
      }

      const digest = sha256(JSON.stringify({ proj: proj.code, reqs: reqs.length, mocs: mocs.length, generatedAt }));
      const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Data Book Regulatório ANP — ${escapeHtml(proj.code)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0F172A; margin: 32px; line-height: 1.45; }
  h1 { font-size: 22px; margin: 0 0 6px; }
  h2 { font-size: 15px; margin: 28px 0 10px; border-bottom: 1px solid #CBD5E1; padding-bottom: 6px; }
  .meta { color: #475569; font-size: 12px; margin-bottom: 20px; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 8px; }
  th, td { border: 1px solid #CBD5E1; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #F1F5F9; font-weight: 600; }
  .mono { font-family: ui-monospace, SFMono-Regular, monospace; }
  .ok { color: #166534; font-weight: 600; }
  .bad { color: #991B1B; font-weight: 600; }
  .warn { color: #92400E; font-weight: 600; }
  @media print { body { margin: 16px; } }
</style>
</head>
<body>
  <h1>Data Book Regulatório — ${escapeHtml(proj.name)}</h1>
  <div class="meta">
    Código: <span class="mono">${escapeHtml(proj.code)}</span> · Poço: <span class="mono">${escapeHtml(proj.well_name)}</span> · Pressão: ${escapeHtml(proj.pressure_psi)} psi · Classe: ${escapeHtml(proj.service_class)}<br />
    Emitido em: <span class="mono">${escapeHtml(generatedAt)}</span> · Hash de Integridade: <span class="mono">${escapeHtml(digest.slice(0, 24))}</span>
  </div>
  <h2>1. Estrutura de Equipamentos (BOM)</h2>
  <table>
    <thead><tr><th>Código</th><th>Equipamento</th><th>Disciplina</th><th>Fornecedor</th><th>Classe Material</th><th>Pressão (psi)</th><th>Criticidade</th></tr></thead>
    <tbody>
      ${bom
        .map(
          (b) => `<tr><td class="mono">${escapeHtml(b.code)}</td><td>${escapeHtml(b.name)}</td><td>${escapeHtml(b.discipline)}</td><td>${escapeHtml(b.supplier)}</td><td>${escapeHtml(b.material_class)}</td><td class="mono">${escapeHtml(b.pressure_rating_psi)}</td><td>${escapeHtml(b.criticality)}</td></tr>`
        )
        .join('')}
    </tbody>
  </table>
  <h2>2. Matriz de Rastreabilidade e Conformidade (${reqs.length} Requisitos)</h2>
  <table>
    <thead><tr><th>Código</th><th>Requisito</th><th>Norma / Cláusula</th><th>Status</th><th>Score QV</th><th>Verificação</th><th>Evidência / Alegação</th></tr></thead>
    <tbody>
      ${reqs
        .map((r) => {
          const cls = r.status === 'CONFORME' ? 'ok' : r.status === 'PARCIALMENTE_CONFORME' ? 'warn' : 'bad';
          return `<tr><td class="mono">${escapeHtml(r.code)}</td><td><strong>${escapeHtml(r.title)}</strong><br />${escapeHtml(r.text)}</td><td class="mono">${escapeHtml(r.source_doc_code)} ${escapeHtml(r.source_doc_version)} §${escapeHtml(r.source_clause_number)}</td><td class="${cls}">${escapeHtml(r.status)}</td><td class="mono">${escapeHtml(r.quality_score)}/5</td><td>${escapeHtml(r.verification_method)}</td><td>${escapeHtml(r.supplier_claim)}</td></tr>`;
        })
        .join('')}
    </tbody>
  </table>
  <h2>3. Registro de Desvios Técnicos (MOC) e Assinaturas (${mocs.length})</h2>
  <table>
    <thead><tr><th>Código</th><th>Título / Norma</th><th>Risco</th><th>Status</th><th>Solicitante</th><th>Aprovação / Hash SHA-256</th></tr></thead>
    <tbody>
      ${mocs
        .map(
          (m) => `<tr><td class="mono">${escapeHtml(m.code)}</td><td><strong>${escapeHtml(m.title)}</strong><br /><span class="mono">${escapeHtml(m.norm_ref)}</span></td><td>${escapeHtml(m.risk_level)}</td><td>${escapeHtml(m.status)}</td><td>${escapeHtml(m.requested_by)}</td><td class="mono">${escapeHtml(m.approved_by || 'Pendente')}${m.signature_hash ? `<br />${escapeHtml(String(m.signature_hash).slice(0, 18))}...` : ''}</td></tr>`
        )
        .join('')}
    </tbody>
  </table>
</body>
</html>`;

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="databook_ANP_${proj.code}.html"`);
      res.send(html);
    } catch (err) {
      console.error('[DataBook] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao exportar Data Book.' });
    }
  });

  // === AUDIT LOGS IMUTÁVEIS (APPEND-ONLY + HASH CHAIN) ===
  app.get('/api/v1/audit-trail', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
      const user = req.user!;
      const admin = isGlobalAdmin(user.role);
      const result = admin
        ? await query(
            `SELECT id, timestamp, actor_name as "actorName", actor_role as "actorRole", action,
                    entity_type as "entityType", entity_id as "entityId", summary,
                    before_json::text as "beforeJson", after_json::text as "afterJson",
                    prev_hash as "prevHash", entry_hash as "integrityHash"
             FROM audit_logs
             ORDER BY seq DESC
             LIMIT $1`,
            [limit]
          )
        : await query(
            `SELECT a.id, a.timestamp, a.actor_name as "actorName", a.actor_role as "actorRole", a.action,
                    a.entity_type as "entityType", a.entity_id as "entityId", a.summary,
                    a.before_json::text as "beforeJson", a.after_json::text as "afterJson",
                    a.prev_hash as "prevHash", a.entry_hash as "integrityHash"
             FROM audit_logs a
             LEFT JOIN project_members pm ON pm.project_id = a.project_id AND pm.user_id = $2
             WHERE a.actor_id = $2 OR pm.user_id IS NOT NULL
             ORDER BY a.seq DESC
             LIMIT $1`,
            [limit, user.id]
          );
      res.json(result.rows);
    } catch (err) {
      console.error('[AuditLogs] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao consultar trilha de auditoria.' });
    }
  });
}

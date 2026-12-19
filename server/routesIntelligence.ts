import type { Express } from 'express';
import { AIProviderRouter } from '../src/services/ai/providerRouter';
import type {
  ImpactGraphEdge,
  ImpactGraphNode,
  SearchHit,
  StandardClause,
} from '../src/types/platform';
import {
  computeClauseDiff,
  evaluateClauseCompliance,
  normalizeNormCode,
  rankClausesHybrid,
  segmentTextIntoClauses,
} from '../src/utils/normativeEngine';
import {
  type AuthedRequest,
  isGlobalAdmin,
  requireAuth,
  requireRoles,
  verifyProjectIdAccess,
} from './auth';
import { query, recordAuditLog, withTransaction } from './db';
import { extractDocumentToClauses } from './idp';
import { findRecurringMatchesForText } from './routesRecurring';
import {
  computeDeterministicEmbedding,
  makeId,
  sanitizeFileName,
  toPgVectorLiteral,
  validateUploadMagicBytes,
} from './security';
import { getPrivateObject } from './storage';

interface ClauseDbRow {
  id: string;
  document_id: string;
  doc_code: string;
  doc_version: string;
  section: string;
  clause_number: string;
  title: string;
  text: string;
  page: number;
  anchor_id: string;
  obligation: StandardClause['obligation'];
  cited_codes_json: string[];
  units_found_json: string[];
  numeric_specs_json: string[];
}

function mapClauseRow(r: ClauseDbRow): StandardClause {
  return {
    id: r.id,
    documentId: r.document_id,
    docCode: r.doc_code,
    docVersion: r.doc_version,
    section: r.section,
    clauseNumber: r.clause_number,
    title: r.title,
    text: r.text,
    page: Number(r.page),
    anchorId: r.anchor_id,
    obligation: r.obligation,
    citedCodes: Array.isArray(r.cited_codes_json) ? r.cited_codes_json : [],
    unitsFound: Array.isArray(r.units_found_json) ? r.units_found_json : [],
    numericSpecs: Array.isArray(r.numeric_specs_json) ? r.numeric_specs_json : [],
  };
}

async function loadAllClauses(excludeDocId?: string | null, onlyReference = false): Promise<StandardClause[]> {
  const params: unknown[] = [];
  let sql = `
    SELECT c.id, c.document_id, c.doc_code, c.doc_version, c.section, c.clause_number,
           c.title, c.text, c.page, c.anchor_id, c.obligation,
           c.cited_codes_json, c.units_found_json, c.numeric_specs_json
    FROM clauses c
    JOIN documents d ON d.id = c.document_id
    WHERE 1=1
  `;
  if (excludeDocId) {
    params.push(excludeDocId);
    sql += ` AND c.document_id != $${params.length}`;
  }
  if (onlyReference) {
    sql += ` AND d.is_reference = TRUE`;
  }
  const res = await query<ClauseDbRow>(sql, params);
  return res.rows.map(mapClauseRow);
}

export function registerIntelligenceRoutes(app: Express) {
  // === BUSCA HÍBRIDA PGVECTOR + TSVECTOR GIN (CTRL+K) ===
  app.get('/api/v1/search', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (!q) {
        res.json({ query: '', hits: [] });
        return;
      }
      const user = req.user!;
      const admin = isGlobalAdmin(user.role);
      const hits: SearchHit[] = [];

      // 1. Cláusulas via busca híbrida PostgreSQL: Full-Text (tsvector) + Vetorial (pgvector cosine)
      const qVec = toPgVectorLiteral(computeDeterministicEmbedding(q));
      const clauseRes = await query<
        ClauseDbRow & { hybrid_score: number }
      >(
        `SELECT c.id, c.document_id, c.doc_code, c.doc_version, c.section, c.clause_number,
                c.title, c.text, c.page, c.anchor_id, c.obligation,
                c.cited_codes_json, c.units_found_json, c.numeric_specs_json,
                (
                  COALESCE(ts_rank_cd(c.tsv, plainto_tsquery('portuguese', $1)), 0) * 4.0 +
                  CASE WHEN c.embedding IS NOT NULL THEN (1.0 - (c.embedding <=> $2::vector)) * 3.0 ELSE 0 END +
                  CASE WHEN lower(c.doc_code) LIKE lower($3) OR lower(c.title) LIKE lower($3) THEN 2.0 ELSE 0 END
                ) AS hybrid_score
         FROM clauses c
         WHERE c.tsv @@ plainto_tsquery('portuguese', $1)
            OR lower(c.doc_code) LIKE lower($3)
            OR lower(c.title) LIKE lower($3)
            OR lower(c.text) LIKE lower($3)
            OR (c.embedding IS NOT NULL AND (1.0 - (c.embedding <=> $2::vector)) > 0.25)
         ORDER BY hybrid_score DESC
         LIMIT 12`,
        [q, qVec, `%${q}%`]
      );

      for (const r of clauseRes.rows) {
        hits.push({
          kind: 'clausula',
          id: r.id,
          code: `${r.doc_code} §${r.clause_number}`,
          title: r.title,
          snippet: r.text.slice(0, 180),
          score: Number(Number(r.hybrid_score || 0).toFixed(2)),
          docCode: r.doc_code,
          docVersion: r.doc_version,
          page: r.page,
          obligation: r.obligation,
        });
      }

      const like = `%${q}%`;

      // 2. Requisitos (escopo anti-IDOR)
      const reqRes = await query<{
        id: string;
        code: string;
        title: string;
        text: string;
        doc_code: string | null;
        doc_version: string | null;
      }>(
        admin
          ? `SELECT id, code, title, text, source_doc_code as doc_code, source_doc_version as doc_version
             FROM requirements WHERE code ILIKE $1 OR title ILIKE $1 OR text ILIKE $1 LIMIT 8`
          : `SELECT r.id, r.code, r.title, r.text, r.source_doc_code as doc_code, r.source_doc_version as doc_version
             FROM requirements r
             JOIN project_members pm ON pm.project_id = r.project_id AND pm.user_id = $2
             WHERE r.code ILIKE $1 OR r.title ILIKE $1 OR r.text ILIKE $1 LIMIT 8`,
        admin ? [like] : [like, user.id]
      );
      for (const rr of reqRes.rows) {
        hits.push({
          kind: 'requisito',
          id: rr.id,
          code: rr.code,
          title: rr.title,
          snippet: rr.text.slice(0, 160),
          score: 3.5,
          docCode: rr.doc_code || undefined,
          docVersion: rr.doc_version || undefined,
        });
      }

      // 3. Equipamentos BOM (escopo anti-IDOR)
      const eqRes = await query<{ id: string; code: string; name: string; mat: string; supplier: string }>(
        admin
          ? `SELECT id, code, name, material_class as mat, supplier
             FROM bom_equipment WHERE code ILIKE $1 OR name ILIKE $1 OR material_class ILIKE $1 LIMIT 5`
          : `SELECT e.id, e.code, e.name, e.material_class as mat, e.supplier
             FROM bom_equipment e
             JOIN project_members pm ON pm.project_id = e.project_id AND pm.user_id = $2
             WHERE e.code ILIKE $1 OR e.name ILIKE $1 OR e.material_class ILIKE $1 LIMIT 5`,
        admin ? [like] : [like, user.id]
      );
      for (const eq of eqRes.rows) {
        hits.push({
          kind: 'equipamento',
          id: eq.id,
          code: eq.code,
          title: eq.name,
          snippet: `${eq.mat} · ${eq.supplier}`,
          score: 3.1,
        });
      }

      // 4. MOCs (escopo anti-IDOR)
      const mocRes = await query<{ id: string; code: string; title: string; status: string; risk: string }>(
        admin
          ? `SELECT id, code, title, status, risk_level as risk
             FROM mocs WHERE code ILIKE $1 OR title ILIKE $1 OR norm_ref ILIKE $1 LIMIT 5`
          : `SELECT m.id, m.code, m.title, m.status, m.risk_level as risk
             FROM mocs m
             JOIN project_members pm ON pm.project_id = m.project_id AND pm.user_id = $2
             WHERE m.code ILIKE $1 OR m.title ILIKE $1 OR m.norm_ref ILIKE $1 LIMIT 5`,
        admin ? [like] : [like, user.id]
      );
      for (const m of mocRes.rows) {
        hits.push({
          kind: 'moc',
          id: m.id,
          code: m.code,
          title: m.title,
          snippet: `Status: ${m.status} · Risco: ${m.risk}`,
          score: 3.0,
        });
      }

      // 5. Questões Recorrentes (Memória Técnica Global)
      const recRes = await query<{
        id: string;
        titulo: string;
        categoria: string;
        parecer_validado: string;
        vezes_reutilizado: number;
      }>(
        `SELECT id, titulo, categoria, parecer_validado, vezes_reutilizado
         FROM recurring_knowledge_cards
         WHERE status = 'HOMOLOGADO'
           AND (
             tsv @@ plainto_tsquery('portuguese', $1)
             OR titulo ILIKE $2
             OR parecer_validado ILIKE $2
           )
         LIMIT 5`,
        [q, like]
      );
      for (const rc of recRes.rows) {
        hits.push({
          kind: 'recorrente',
          id: rc.id,
          code: rc.categoria,
          title: rc.titulo,
          snippet: rc.parecer_validado.slice(0, 160),
          score: 3.6,
        });
      }

      res.json({ query: q, hits: hits.sort((a, b) => b.score - a.score).slice(0, 24) });
    } catch (err) {
      console.error('[Search] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao executar busca híbrida.' });
    }
  });

  // === HOVER CARD DE CITAÇÃO NORMATIVA ===
  app.get('/api/v1/clauses/lookup', requireAuth, async (req, res) => {
    try {
      const rawCode = String(req.query.code || '').trim();
      if (!rawCode) {
        res.status(400).json({ error: 'Informe o código da norma citada.' });
        return;
      }
      const norm = normalizeNormCode(rawCode);
      const docRes = await query<{
        id: string;
        code: string;
        title: string;
        version: string;
        validity: string;
        source_group: string;
      }>(
        `SELECT id, code, title, version, validity, source_group
         FROM documents
         WHERE upper(code) = upper($1) OR upper(code) LIKE upper($2)
         ORDER BY CASE validity WHEN 'Vigente' THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 1`,
        [norm, `%${norm.split('-')[0]}%`]
      );
      const doc = docRes.rows[0];
      if (!doc) {
        res.status(404).json({ error: `Norma "${rawCode}" não encontrada na biblioteca.` });
        return;
      }
      const clauseRes = await query(
        `SELECT clause_number as "clauseNumber", title, text, page, obligation
         FROM clauses WHERE document_id = $1 ORDER BY page ASC, id ASC LIMIT 1`,
        [doc.id]
      );
      res.json({
        docId: doc.id,
        code: doc.code,
        title: doc.title,
        version: doc.version,
        validity: doc.validity,
        sourceGroup: doc.source_group,
        clause: clauseRes.rows[0] || null,
      });
    } catch (err) {
      console.error('[Clauses] Lookup erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao consultar citação normativa.' });
    }
  });

  // === COMPARADOR VISUAL (REDLINE DIFF) ===
  app.get('/api/v1/diff', requireAuth, async (req, res) => {
    try {
      const leftDocId = String(req.query.leftDocId || '');
      const rightDocId = String(req.query.rightDocId || '');
      if (!leftDocId || !rightDocId) {
        res.status(400).json({ error: 'Selecione dois documentos para comparação.' });
        return;
      }

      const [leftRes, rightRes] = await Promise.all([
        query(`SELECT id, code, title, version, validity FROM documents WHERE id = $1 LIMIT 1`, [leftDocId]),
        query(`SELECT id, code, title, version, validity FROM documents WHERE id = $1 LIMIT 1`, [rightDocId]),
      ]);
      if (leftRes.rows.length === 0 || rightRes.rows.length === 0) {
        res.status(404).json({ error: 'Um ou ambos documentos não foram encontrados.' });
        return;
      }

      const [leftClauses, rightClauses] = await Promise.all([
        query<{ clauseNumber: string; text: string; page: number; section: string }>(
          `SELECT clause_number as "clauseNumber", text, page, section FROM clauses WHERE document_id = $1 ORDER BY page ASC, id ASC`,
          [leftDocId]
        ),
        query<{ clauseNumber: string; text: string; page: number; section: string }>(
          `SELECT clause_number as "clauseNumber", text, page, section FROM clauses WHERE document_id = $1 ORDER BY page ASC, id ASC`,
          [rightDocId]
        ),
      ]);

      const segments = computeClauseDiff(leftClauses.rows, rightClauses.rows);
      res.json({
        leftDoc: leftRes.rows[0],
        rightDoc: rightRes.rows[0],
        summary: {
          equal: segments.filter((s) => s.type === 'equal').length,
          modified: segments.filter((s) => s.type === 'modify').length,
          inserted: segments.filter((s) => s.type === 'insert').length,
          deleted: segments.filter((s) => s.type === 'delete').length,
        },
        segments,
      });
    } catch (err) {
      console.error('[Diff] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao gerar comparação visual.' });
    }
  });

  // === CONTROLE DE REVISÕES MULTI-ANO (1 A 5 ANOS) ===
  app.get('/api/v1/projects/:id/revisions', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const allowed = await verifyProjectIdAccess(req.user!, req.params.id);
      if (!allowed) {
        res.status(403).json({ error: 'Sem permissão para acessar revisões deste projeto.' });
        return;
      }
      const rows = await query(
        `SELECT id, project_id as "projectId", year_number as "yearNumber",
                revision_label as "revisionLabel", document_id as "documentId",
                previous_doc_id as "previousDocId", baseline_doc_id as "baselineDocId",
                baseline_id as "baselineId", impacto_tecnico as "impactoTecnico",
                impacto_prazo_dias as "impactoPrazoDias",
                impacto_financeiro_estimado::float as "impactoFinanceiroEstimado",
                currency, gera_aditivo_contratual as "geraAditivoContratual",
                diff_vs_previous_summary_json as "diffVsPreviousSummary",
                diff_vs_baseline_summary_json as "diffVsBaselineSummary",
                linked_addendum_moc_id as "linkedAddendumMocId",
                assessed_by as "assessedBy", assessed_at as "assessedAt"
         FROM revision_impact_assessments
         WHERE project_id = $1
         ORDER BY year_number ASC, assessed_at DESC`,
        [req.params.id]
      );
      res.json(rows.rows);
    } catch (err) {
      console.error('[Revisions] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao carregar revisões multi-ano.' });
    }
  });

  app.post(
    '/api/v1/projects/:id/revisions',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'ORCAMENTACAO_PROPOSTAS', 'COMERCIAL_VENDAS']),
    async (req: AuthedRequest, res) => {
      try {
        const allowed = await verifyProjectIdAccess(req.user!, req.params.id);
        if (!allowed) {
          res.status(403).json({ error: 'Sem permissão neste projeto.' });
          return;
        }
        const body = (req.body || {}) as Record<string, unknown>;
        const revisionLabel = String(body.revisionLabel || '').trim().slice(0, 60);
        const yearNumber = Math.min(5, Math.max(1, Number(body.yearNumber) || 1));
        if (!revisionLabel) {
          res.status(400).json({ error: 'Informe o identificador da revisão (ex.: Rev. 2 / 2026).' });
          return;
        }

        const documentId = body.documentId ? String(body.documentId) : null;
        const previousDocId = body.previousDocId ? String(body.previousDocId) : null;
        const baselineDocId = body.baselineDocId ? String(body.baselineDocId) : null;

        const summarizePair = async (leftId: string | null, rightId: string | null) => {
          if (!leftId || !rightId) return {};
          const [lc, rc] = await Promise.all([
            query<{ clauseNumber: string; text: string; page: number; section: string }>(
              `SELECT clause_number as "clauseNumber", text, page, section FROM clauses WHERE document_id = $1 ORDER BY page ASC, id ASC`,
              [leftId]
            ),
            query<{ clauseNumber: string; text: string; page: number; section: string }>(
              `SELECT clause_number as "clauseNumber", text, page, section FROM clauses WHERE document_id = $1 ORDER BY page ASC, id ASC`,
              [rightId]
            ),
          ]);
          const segs = computeClauseDiff(lc.rows, rc.rows);
          return {
            equal: segs.filter((s) => s.type === 'equal').length,
            modified: segs.filter((s) => s.type === 'modify').length,
            inserted: segs.filter((s) => s.type === 'insert').length,
            deleted: segs.filter((s) => s.type === 'delete').length,
          };
        };

        const [diffPrev, diffBase] = await Promise.all([
          summarizePair(previousDocId, documentId),
          summarizePair(baselineDocId, documentId),
        ]);

        const id = makeId('rev');
        const impactDays = Math.round(Number(body.impactoPrazoDias) || 0);
        const impactValue = Number(body.impactoFinanceiroEstimado) || 0;
        const geraAditivo = Boolean(body.geraAditivoContratual);
        const impactoTecnico = String(body.impactoTecnico || '').trim().slice(0, 2000);
        const currency = String(body.currency || 'BRL').slice(0, 8);

        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO revision_impact_assessments (
              id, project_id, year_number, revision_label, document_id, previous_doc_id, baseline_doc_id,
              impacto_tecnico, impacto_prazo_dias, impacto_financeiro_estimado, currency,
              gera_aditivo_contratual, diff_vs_previous_summary_json, diff_vs_baseline_summary_json, assessed_by
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15)`,
            [
              id,
              req.params.id,
              yearNumber,
              revisionLabel,
              documentId,
              previousDocId,
              baselineDocId,
              impactoTecnico,
              impactDays,
              impactValue,
              currency,
              geraAditivo,
              JSON.stringify(diffPrev),
              JSON.stringify(diffBase),
              req.user!.name,
            ]
          );

          await client.query(
            `UPDATE projects
             SET revisions_count = revisions_count + 1,
                 status_prazo = CASE WHEN $2 > 0 THEN 'EM_REVISAO' ELSE status_prazo END,
                 updated_at = NOW()
             WHERE id = $1`,
            [req.params.id, impactDays]
          );

          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'REVISAO_MULTI_ANO_REGISTRADA',
              entityType: 'revision_impact_assessment',
              entityId: id,
              projectId: req.params.id,
              summary: `Revisão "${revisionLabel}" (Ano ${yearNumber}) avaliada: ${impactDays} dias, ${currency} ${impactValue.toFixed(2)}, aditivo=${geraAditivo ? 'SIM' : 'NÃO'}.`,
              after: { revisionLabel, yearNumber, impactDays, impactValue, geraAditivo },
            },
            client
          );
        });

        res.status(201).json({
          id,
          yearNumber,
          revisionLabel,
          impactoPrazoDias: impactDays,
          impactoFinanceiroEstimado: impactValue,
          geraAditivoContratual: geraAditivo,
          diffVsPreviousSummary: diffPrev,
          diffVsBaselineSummary: diffBase,
        });
      } catch (err) {
        console.error('[Revisions] Erro ao registrar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao registrar avaliação de revisão.' });
      }
    }
  );

  // === GRAFO DE CITAÇÕES E IMPACTO (ANTI-IDOR) ===
  app.get('/api/v1/graph', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const projectId = String(req.query.projectId || '').trim();
      if (!projectId) {
        res.status(400).json({ error: 'projectId obrigatório.' });
        return;
      }
      const allowed = await verifyProjectIdAccess(req.user!, projectId);
      if (!allowed) {
        res.status(403).json({ error: 'Sem permissão de acesso a este projeto.' });
        return;
      }
      const filterCode = req.query.docCode ? String(req.query.docCode).toUpperCase() : null;

      const nodes: ImpactGraphNode[] = [];
      const edges: ImpactGraphEdge[] = [];
      const seenNodes = new Set<string>();
      const addNode = (n: ImpactGraphNode) => {
        if (!seenNodes.has(n.id)) {
          seenNodes.add(n.id);
          nodes.push(n);
        }
      };

      const docsRes = await query<{
        id: string;
        code: string;
        title: string;
        version: string;
        validity: string;
        source_group: string;
      }>(`SELECT id, code, title, version, validity, source_group FROM documents WHERE is_reference = TRUE`);

      const latestDocByCode = new Map<string, (typeof docsRes.rows)[number]>();
      for (const d of docsRes.rows) {
        const curr = latestDocByCode.get(d.code);
        if (!curr || (d.validity === 'Vigente' && curr.validity !== 'Vigente')) {
          latestDocByCode.set(d.code, d);
        }
      }
      for (const d of latestDocByCode.values()) {
        addNode({
          id: `doc:${d.code}`,
          kind: 'norma',
          label: d.code,
          sublabel: `${d.version} · ${d.source_group}`,
          status: d.validity,
          version: d.version,
        });
      }

      const clauses = await loadAllClauses(null, true);
      const seenCitation = new Set<string>();
      for (const c of clauses) {
        if (!latestDocByCode.has(c.docCode)) continue;
        for (const cited of c.citedCodes) {
          const targetCode = normalizeNormCode(cited);
          if (targetCode !== c.docCode && latestDocByCode.has(targetCode)) {
            const edgeId = `cite:${c.docCode}->${targetCode}`;
            if (!seenCitation.has(edgeId)) {
              seenCitation.add(edgeId);
              edges.push({
                id: edgeId,
                source: `doc:${c.docCode}`,
                target: `doc:${targetCode}`,
                label: 'cita',
              });
            }
          }
        }
      }

      const [reqRes, eqRes, mocRes] = await Promise.all([
        query<{
          id: string;
          code: string;
          title: string;
          status: string;
          suspect_link: boolean;
          source_doc_code: string | null;
          equipment_id: string | null;
        }>(
          `SELECT id, code, title, status, suspect_link, source_doc_code, equipment_id
           FROM requirements WHERE project_id = $1`,
          [projectId]
        ),
        query<{ id: string; code: string; name: string; status: string }>(
          `SELECT id, code, name, status FROM bom_equipment WHERE project_id = $1`,
          [projectId]
        ),
        query<{ id: string; code: string; title: string; status: string; requirement_id: string | null }>(
          `SELECT id, code, title, status, requirement_id FROM mocs WHERE project_id = $1`,
          [projectId]
        ),
      ]);

      const eqMap = new Map(eqRes.rows.map((e) => [e.id, e]));
      const filteredReqs = filterCode
        ? reqRes.rows.filter((r) => (r.source_doc_code || '').toUpperCase().includes(filterCode))
        : reqRes.rows.slice(0, 12);

      for (const r of filteredReqs) {
        addNode({
          id: `req:${r.id}`,
          kind: 'requisito',
          label: r.code,
          sublabel: r.title.slice(0, 38),
          status: r.suspect_link ? 'SUSPECT' : r.status,
        });
        if (r.source_doc_code && latestDocByCode.has(r.source_doc_code)) {
          edges.push({
            id: `e:${r.source_doc_code}->${r.id}`,
            source: `doc:${r.source_doc_code}`,
            target: `req:${r.id}`,
            label: r.suspect_link ? 'impactado' : 'rege',
            suspect: Boolean(r.suspect_link),
          });
        }
        if (r.equipment_id && eqMap.has(r.equipment_id)) {
          const eq = eqMap.get(r.equipment_id)!;
          addNode({
            id: `eq:${eq.id}`,
            kind: 'equipamento',
            label: eq.code,
            sublabel: eq.name.slice(0, 32),
            status: eq.status,
          });
          edges.push({
            id: `e:${r.id}->${eq.id}`,
            source: `req:${r.id}`,
            target: `eq:${eq.id}`,
            label: 'aplica-se',
            suspect: Boolean(r.suspect_link),
          });
        }
      }

      for (const m of mocRes.rows) {
        if (m.requirement_id && seenNodes.has(`req:${m.requirement_id}`)) {
          addNode({
            id: `moc:${m.id}`,
            kind: 'moc',
            label: m.code,
            sublabel: m.status,
            status: m.status,
          });
          edges.push({
            id: `e:${m.requirement_id}->${m.id}`,
            source: `req:${m.requirement_id}`,
            target: `moc:${m.id}`,
            label: 'desvio',
            suspect: true,
          });
        }
      }

      res.json({ nodes, edges });
    } catch (err) {
      console.error('[Graph] Erro:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao montar grafo de impacto.' });
    }
  });

  // === ESTÚDIO DE AUDITORIA (ANTI-IDOR + S3 + PGVECTOR) ===
  app.get('/api/v1/audits', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const admin = isGlobalAdmin(user.role);
      const projectId = req.query.projectId ? String(req.query.projectId) : null;

      if (projectId) {
        const ok = await verifyProjectIdAccess(user, projectId);
        if (!ok) {
          res.status(403).json({ error: 'Sem permissão para consultar auditorias deste projeto.' });
          return;
        }
      }

      const result = projectId
        ? await query(`SELECT * FROM audit_runs WHERE project_id = $1 ORDER BY executed_at DESC`, [projectId])
        : admin
        ? await query(`SELECT * FROM audit_runs ORDER BY executed_at DESC`)
        : await query(
            `SELECT a.* FROM audit_runs a
             JOIN project_members pm ON pm.project_id = a.project_id AND pm.user_id = $1
             ORDER BY a.executed_at DESC`,
            [user.id]
          );

      res.json(
        result.rows.map((r) => ({
          id: r.id,
          projectId: r.project_id,
          documentId: r.document_id,
          documentName: r.document_name,
          baselineId: r.baseline_id,
          executedBy: r.executed_by,
          executedAt: r.executed_at,
          overallQualityScore: Number(r.overall_quality_score),
          complianceRate: Number(r.compliance_rate),
          totalClauses: Number(r.total_clauses),
          conformingCount: Number(r.conforming_count),
          nonConformingCount: Number(r.non_conforming_count),
          conflictCount: Number(r.conflict_count),
          ambiguousCount: Number(r.ambiguous_count),
          aiEnriched: Boolean(r.ai_enriched),
        }))
      );
    } catch (err) {
      console.error('[Audits] Erro ao listar:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao listar auditorias.' });
    }
  });

  app.get('/api/v1/audits/:runId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const runRes = await query(`SELECT * FROM audit_runs WHERE id = $1 LIMIT 1`, [req.params.runId]);
      const run = runRes.rows[0];
      if (!run) {
        res.status(404).json({ error: 'Execução de auditoria não encontrada.' });
        return;
      }
      const allowed = await verifyProjectIdAccess(req.user!, String(run.project_id));
      if (!allowed) {
        res.status(403).json({ error: 'Sem permissão para acessar esta auditoria.' });
        return;
      }
      const findingsRes = await query(
        `SELECT * FROM audit_findings WHERE audit_run_id = $1 ORDER BY clause_index ASC`,
        [req.params.runId]
      );

      res.json({
        id: run.id,
        projectId: run.project_id,
        documentId: run.document_id,
        documentName: run.document_name,
        baselineId: run.baseline_id,
        executedBy: run.executed_by,
        executedAt: run.executed_at,
        overallQualityScore: Number(run.overall_quality_score),
        complianceRate: Number(run.compliance_rate),
        totalClauses: Number(run.total_clauses),
        conformingCount: Number(run.conforming_count),
        nonConformingCount: Number(run.non_conforming_count),
        conflictCount: Number(run.conflict_count),
        ambiguousCount: Number(run.ambiguous_count),
        aiEnriched: Boolean(run.ai_enriched),
        findings: findingsRes.rows.map((f) => ({
          id: f.id,
          auditRunId: f.audit_run_id,
          clauseIndex: Number(f.clause_index),
          status: f.status,
          scoreQualidade: Number(f.score_qualidade),
          nivelConfianca: Number(f.nivel_confianca),
          trechoDocumentoUsuario: f.trecho_documento_usuario,
          pagina: Number(f.pagina),
          ancoraId: f.ancora_id,
          normaReferenciaCodigo: f.norma_referencia_codigo,
          normaReferenciaVersao: f.norma_referencia_versao,
          normaReferenciaClausula: f.norma_referencia_clausula,
          normaReferenciaTexto: f.norma_referencia_texto,
          normaReferenciaOrigem: f.norma_referencia_origem,
          normaPrecedenciaRank: f.norma_precedencia_rank !== null ? Number(f.norma_precedencia_rank) : null,
          justificativaTecnica: f.justificativa_tecnica,
          sugestaoCorrecao: f.sugestao_correcao,
          issues: Array.isArray(f.issues_json) ? f.issues_json : [],
          decision: f.decision,
          decisionNote: f.decision_note,
          decidedBy: f.decided_by,
          decidedAt: f.decided_at,
          linkedMocId: f.linked_moc_id,
          aiEnriched: Boolean(f.ai_enriched),
        })),
      });
    } catch (err) {
      console.error('[Audits] Erro ao obter run:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro ao carregar auditoria.' });
    }
  });

  app.post(
    '/api/v1/audits/run',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'COMERCIAL_VENDAS', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO']),
    async (req: AuthedRequest, res) => {
      try {
        const { projectId, documentId, documentName, rawText, fileName, contentBase64, enrichWithAi } = (req.body ||
          {}) as {
          projectId?: string;
          documentId?: string;
          documentName?: string;
          rawText?: string;
          fileName?: string;
          contentBase64?: string;
          enrichWithAi?: boolean;
        };

        if (!projectId) {
          res.status(400).json({ error: 'Informe o projeto alvo da auditoria.' });
          return;
        }
        const allowed = await verifyProjectIdAccess(req.user!, projectId);
        if (!allowed) {
          res.status(403).json({ error: 'Sem permissão para executar auditoria neste projeto.' });
          return;
        }

        const projRes = await query<{ id: string; code: string; active_baseline_id: string | null }>(
          `SELECT id, code, active_baseline_id FROM projects WHERE id = $1 LIMIT 1`,
          [projectId]
        );
        const proj = projRes.rows[0];
        if (!proj) {
          res.status(404).json({ error: 'Projeto não encontrado.' });
          return;
        }

        let resolvedName = documentName || fileName || 'Especificação Submetida';
        let targetClauses: Array<{ text: string; page: number; anchorId: string }> = [];

        if (contentBase64 && fileName) {
          const safeName = sanitizeFileName(fileName);
          const buffer = Buffer.from(contentBase64, 'base64');
          const magic = validateUploadMagicBytes(buffer, safeName);
          if (!magic.ok) {
            res.status(400).json({ error: magic.error || 'Arquivo inválido.' });
            return;
          }
          const ext = await extractDocumentToClauses(buffer, safeName, 'AUD-DOC');
          targetClauses = ext.clauses.map((c) => ({ text: c.text, page: c.page, anchorId: c.anchorId }));
          resolvedName = safeName;
        } else if (rawText && rawText.trim().length > 0) {
          const seg = segmentTextIntoClauses(rawText, 'AUD-TXT');
          targetClauses = seg.map((c) => ({ text: c.text, page: c.page, anchorId: c.anchorId }));
        } else if (documentId) {
          const docRes = await query<{ id: string; title: string; s3_key: string; file_name: string }>(
            `SELECT id, title, s3_key, file_name FROM documents WHERE id = $1 LIMIT 1`,
            [documentId]
          );
          const doc = docRes.rows[0];
          if (!doc) {
            res.status(404).json({ error: 'Documento selecionado não encontrado.' });
            return;
          }
          resolvedName = doc.title;
          const storedClauses = await query<{ text: string; page: number; anchorId: string }>(
            `SELECT text, page, anchor_id as "anchorId" FROM clauses WHERE document_id = $1 ORDER BY page ASC, id ASC`,
            [documentId]
          );
          if (storedClauses.rows.length > 0) {
            targetClauses = storedClauses.rows;
          } else if (doc.s3_key) {
            const buffer = await getPrivateObject(doc.s3_key);
            const ext = await extractDocumentToClauses(buffer, doc.file_name, 'DOC');
            targetClauses = ext.clauses.map((c) => ({ text: c.text, page: c.page, anchorId: c.anchorId }));
          }
        }

        if (targetClauses.length === 0) {
          res.status(400).json({ error: 'Forneça um documento válido ou cole ao menos uma cláusula técnica para auditar.' });
          return;
        }

        const [corpus, docsRes, precRes] = await Promise.all([
          loadAllClauses(documentId || null, true),
          query<{ id: string; source_group: string; validity: string }>(
            `SELECT id, source_group, validity FROM documents`
          ),
          query<{ rank: number; sourceGroup: string; label: string; description: string }>(
            `SELECT rank, source_group as "sourceGroup", label, description FROM precedence_rules ORDER BY rank ASC`
          ),
        ]);

        const srcMap = new Map(docsRes.rows.map((d) => [d.id, d.source_group]));
        const valMap = new Map(docsRes.rows.map((d) => [d.id, d.validity]));

        const evaluated = targetClauses.slice(0, 40).map((c) => {
          // Usa também o ranking híbrido para garantir melhor candidato de referência
          const topMatches = rankClausesHybrid(c.text, corpus, 12).map((m) => m.clause);
          return evaluateClauseCompliance({
            clauseText: c.text,
            page: c.page,
            anchorId: c.anchorId,
            corpusClauses: topMatches.length > 0 ? topMatches : corpus,
            docSourceGroupByDocId: srcMap,
            docValidityByDocId: valMap,
            precedenceRules: precRes.rows,
          });
        });

        // Consulta simultânea à Memória Técnica Global (Questões Recorrentes HOMOLOGADAS)
        const recurringMatchesByIdx = await Promise.all(
          evaluated.map((e) => findRecurringMatchesForText(e.trechoDocumentoUsuario, 2))
        );
        const recurringHitsCount = recurringMatchesByIdx.filter((m) => m.length > 0).length;

        let didAiEnrich = false;
        let aiProviderUsed = 'Somente Motor Determinístico';
        const guardrailStatusByIdx = new Map<number, 'VERIFICADO' | 'REVISAO_HUMANA_OBRIGATORIA'>();

        if (enrichWithAi) {
          const candidates = evaluated
            .map((e, i) => ({
              index: i,
              status: e.status,
              text: e.trechoDocumentoUsuario,
              normCode: e.normaReferenciaCodigo,
              normVersion: e.normaReferenciaVersao,
            }))
            .filter((c) => c.status !== 'CONFORME')
            .slice(0, 12);

          if (candidates.length > 0) {
            const routerRes = await AIProviderRouter.enrichAuditFindings(proj.id, candidates);
            aiProviderUsed = routerRes.providerUsed;
            for (const item of routerRes.enriched) {
              if (evaluated[item.index]) {
                evaluated[item.index].justificativaTecnica = item.justificativaTecnica;
                evaluated[item.index].sugestaoCorrecao = item.sugestaoCorrecao;
                guardrailStatusByIdx.set(item.index, item.guardrailStatus);
              }
            }
            didAiEnrich = routerRes.modeUsed !== 'DETERMINISTIC_ONLY' && routerRes.enriched.length > 0;
          }
        }

        const runId = makeId('run');
        const avgScore = evaluated.reduce((s, e) => s + e.scoreQualidade, 0) / Math.max(1, evaluated.length);
        const conforming = evaluated.filter((e) => e.status === 'CONFORME').length;
        const nonConforming = evaluated.filter((e) => e.status === 'NAO_CONFORME' || e.status === 'AUSENTE').length;
        const conflicts = evaluated.filter((e) => e.status === 'CONFLITO_NORMATIVO').length;
        const ambiguous = evaluated.filter((e) => e.issues.length > 0).length;
        const complianceRate = Math.round((conforming / Math.max(1, evaluated.length)) * 100);

        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO audit_runs (
              id, project_id, document_id, document_name, baseline_id, executed_by,
              overall_quality_score, compliance_rate, total_clauses, conforming_count,
              non_conforming_count, conflict_count, ambiguous_count, ai_enriched
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
            [
              runId,
              proj.id,
              documentId || null,
              resolvedName,
              proj.active_baseline_id,
              req.user!.name,
              Number(avgScore.toFixed(1)),
              complianceRate,
              evaluated.length,
              conforming,
              nonConforming,
              conflicts,
              ambiguous,
              didAiEnrich,
            ]
          );

          for (let i = 0; i < evaluated.length; i++) {
            const f = evaluated[i];
            const recMatches = recurringMatchesByIdx[i] || [];
            const enrichedJust =
              recMatches.length > 0
                ? `[QUESTAO_RECORRENTE: ${recMatches[0].titulo} · reuso ${recMatches[0].vezesReutilizado}x] ${f.justificativaTecnica}`
                : f.justificativaTecnica;
            await client.query(
              `INSERT INTO audit_findings (
                id, audit_run_id, clause_index, status, score_qualidade, nivel_confianca,
                trecho_documento_usuario, pagina, ancora_id, norma_referencia_codigo,
                norma_referencia_versao, norma_referencia_clausula, norma_referencia_texto,
                norma_referencia_origem, norma_precedencia_rank, justificativa_tecnica,
                sugestao_correcao, issues_json, decision, ai_enriched
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,'pendente',$19)`,
              [
                makeId('fnd'),
                runId,
                i + 1,
                f.status,
                f.scoreQualidade,
                f.nivelConfianca,
                f.trechoDocumentoUsuario,
                f.pagina,
                f.ancoraId,
                f.normaReferenciaCodigo,
                f.normaReferenciaVersao,
                f.normaReferenciaClausula,
                f.normaReferenciaTexto,
                f.normaReferenciaOrigem,
                f.normaPrecedenciaRank,
                enrichedJust,
                f.sugestaoCorrecao,
                JSON.stringify(f.issues),
                didAiEnrich,
              ]
            );
            void guardrailStatusByIdx;
          }

          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'AUDITORIA_EXECUTADA',
              entityType: 'audit_run',
              entityId: runId,
              projectId: proj.id,
              summary: `Auditoria "${resolvedName}" executada (${evaluated.length} cláusulas, conformidade ${complianceRate}%, ${recurringHitsCount} questão(ões) recorrente(s), provedor: ${aiProviderUsed}).`,
              after: { runId, conforming, nonConforming, conflicts, aiEnriched: didAiEnrich, aiProviderUsed, recurringHitsCount },
            },
            client
          );
        });

        res.status(201).json({
          runId,
          overallQualityScore: Number(avgScore.toFixed(1)),
          complianceRate,
          totalClauses: evaluated.length,
          aiEnriched: didAiEnrich,
          aiProviderUsed,
          recurringHitsCount,
        });
      } catch (err) {
        console.error('[Audits] Erro ao executar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao executar auditoria.' });
      }
    }
  );

  // === HUMAN-IN-THE-LOOP: DECISÃO + ABERTURA DE MOC ===
  app.post(
    '/api/v1/audits/findings/:findingId/decide',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO']),
    async (req: AuthedRequest, res) => {
      const { decision, note } = (req.body || {}) as {
        decision?: 'aceito' | 'moc_aberto' | 'falso_positivo';
        note?: string;
      };
      if (!decision || !['aceito', 'moc_aberto', 'falso_positivo'].includes(decision)) {
        res.status(400).json({ error: 'Decisão inválida.' });
        return;
      }
      if (decision === 'falso_positivo' && (!note || note.trim().length < 5)) {
        res.status(400).json({ error: 'Justificativa técnica obrigatória ao marcar Falso Positivo.' });
        return;
      }

      try {
        const findingCheck = await query<{
          id: string;
          project_id: string;
          project_code: string;
          clause_index: number;
          status: string;
          trecho_documento_usuario: string;
          norma_referencia_codigo: string | null;
          norma_referencia_versao: string | null;
          norma_referencia_clausula: string | null;
          justificativa_tecnica: string;
          sugestao_correcao: string;
          decision: string;
          linked_moc_id: string | null;
        }>(
          `SELECT f.*, r.project_id, p.code as project_code
           FROM audit_findings f
           JOIN audit_runs r ON r.id = f.audit_run_id
           JOIN projects p ON p.id = r.project_id
           WHERE f.id = $1 LIMIT 1`,
          [req.params.findingId]
        );
        const finding = findingCheck.rows[0];
        if (!finding) {
          res.status(404).json({ error: 'Achado não encontrado.' });
          return;
        }
        const allowed = await verifyProjectIdAccess(req.user!, finding.project_id);
        if (!allowed) {
          res.status(403).json({ error: 'Sem permissão para decidir achados deste projeto.' });
          return;
        }

        const now = new Date().toISOString();
        const linkedMocId = await withTransaction(async (client) => {
          let mocId = finding.linked_moc_id;
          if (decision === 'moc_aberto' && !mocId) {
            mocId = makeId('moc');
            const cntRes = await client.query<{ cnt: string }>(
              `SELECT COUNT(*)::text as cnt FROM mocs WHERE project_id = $1`,
              [finding.project_id]
            );
            const seq = Number(cntRes.rows[0]?.cnt || 0) + 1;
            const mocCode = `MOC-${finding.project_code}-${String(seq).padStart(3, '0')}`;
            const risk =
              finding.status === 'NAO_CONFORME' || finding.status === 'CONFLITO_NORMATIVO' ? 'Crítico' : 'Médio';
            await client.query(
              `INSERT INTO mocs (
                id, project_id, code, title, requirement_id, requirement_code, norm_ref,
                justification, mitigation_plan, risk_level, impact_cost, impact_schedule,
                status, requested_by, created_at, updated_at
              ) VALUES ($1,$2,$3,$4,NULL,NULL,$5,$6,$7,$8,'A estimar','A estimar','Aberto',$9,$10,$10)`,
              [
                mocId,
                finding.project_id,
                mocCode,
                `Desvio gerado da auditoria: ${finding.trecho_documento_usuario.slice(0, 75)}`,
                finding.norma_referencia_codigo
                  ? `${finding.norma_referencia_codigo} ${finding.norma_referencia_versao || ''} §${finding.norma_referencia_clausula || ''}`
                  : 'Referência Geral',
                String(note || finding.justificativa_tecnica),
                finding.sugestao_correcao,
                risk,
                req.user!.name,
                now,
              ]
            );
          }

          await client.query(
            `UPDATE audit_findings
             SET decision = $1, decision_note = $2, decided_by = $3, decided_at = $4, linked_moc_id = $5
             WHERE id = $6`,
            [decision, note || null, req.user!.name, now, mocId, finding.id]
          );
          await recordAuditLog(
            {
              actorId: req.user?.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: `ACHADO_${decision.toUpperCase()}`,
              entityType: 'audit_finding',
              entityId: finding.id,
              projectId: finding.project_id,
              summary: `Decisão "${decision}" registrada na cláusula ${finding.clause_index}${note ? `: ${note}` : '.'}`,
              before: { decision: finding.decision },
              after: { decision, note: note || null, linkedMocId: mocId },
            },
            client
          );
          return mocId;
        });

        res.json({ id: finding.id, decision, linkedMocId, decidedBy: req.user!.name, decidedAt: now });
      } catch (err) {
        console.error('[Audits] Erro ao decidir achado:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao registrar decisão.' });
      }
    }
  );
}

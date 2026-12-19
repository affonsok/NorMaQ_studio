import type { Express } from 'express';
import crypto from 'node:crypto';
import type { AiAuthMode, AiProviderMode, AuthUser, UserRole } from '../src/types/platform';
import { AIProviderRouter } from '../src/services/ai/providerRouter';
import {
  type AuthedRequest,
  isGlobalAdmin,
  issueTokenPair,
  requireAuth,
  requireRoles,
  verifyProjectIdAccess,
} from './auth';
import { getConfig } from './config';
import { query, recordAuditLog, withTransaction } from './db';
import {
  assertSafeExternalUrl,
  computeDeterministicEmbedding,
  encryptSecret,
  makeId,
  toPgVectorLiteral,
} from './security';

const VALID_MODES: AiProviderMode[] = [
  'DETERMINISTIC_ONLY',
  'AZURE_OPENAI',
  'COPILOT_STUDIO',
  'GEMINI',
  'OPENAI_COMPATIBLE',
];

const VALID_AUTH_MODES: AiAuthMode[] = [
  'none',
  'api_key',
  'entra_client_credentials',
  'direct_line_secret',
];

function mapRoleFromEntraGroups(groups: string[]): UserRole {
  const cfg = getConfig();
  if (cfg.entraGroupRoleMapJson) {
    try {
      const map = JSON.parse(cfg.entraGroupRoleMapJson) as Record<string, UserRole>;
      for (const g of groups) {
        if (map[g]) return map[g];
      }
    } catch {
      // ignora JSON malformado e usa perfil mínimo seguro
    }
  }
  return 'ENGENHARIA_PROJETO';
}

export function registerCopilotRoutes(app: Express) {
  // === PROVEDORES DE IA & MICROSOFT COPILOT (ADMIN) ===
  app.get(
    '/api/v1/ai-providers',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO']),
    async (_req, res) => {
      try {
        const result = await query(`
          SELECT id, name, mode, endpoint,
                 deployment_name as "deploymentName",
                 embedding_deployment_name as "embeddingDeploymentName",
                 api_version as "apiVersion",
                 auth_mode as "authMode",
                 tenant_id as "tenantId",
                 client_id as "clientId",
                 (api_key_enc IS NOT NULL AND length(api_key_enc) > 0) as "hasApiKey",
                 (client_secret_enc IS NOT NULL AND length(client_secret_enc) > 0) as "hasClientSecret",
                 model_name as "modelName",
                 is_default as "isDefault",
                 enabled,
                 last_test_status as "lastTestStatus",
                 last_test_message as "lastTestMessage",
                 last_test_at as "lastTestAt",
                 updated_by as "updatedBy",
                 updated_at as "updatedAt"
          FROM ai_provider_configs
          ORDER BY is_default DESC, name ASC
        `);
        res.json(result.rows);
      } catch (err) {
        console.error('[AIProviders] Erro ao listar:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao listar provedores de IA.' });
      }
    }
  );

  app.post(
    '/api/v1/ai-providers',
    requireAuth,
    requireRoles(['SUPER_ADMIN']),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const name = String(body.name || '').trim().slice(0, 100);
        const mode = String(body.mode || 'DETERMINISTIC_ONLY') as AiProviderMode;
        const authMode = String(body.authMode || 'api_key') as AiAuthMode;
        const endpoint = String(body.endpoint || '').trim();

        if (!name || !VALID_MODES.includes(mode)) {
          res.status(400).json({ error: 'Informe nome e modo de provedor válido.' });
          return;
        }
        if (!VALID_AUTH_MODES.includes(authMode)) {
          res.status(400).json({ error: 'Modo de autenticação inválido.' });
          return;
        }

        if (endpoint) {
          await assertSafeExternalUrl(endpoint);
          if (mode === 'AZURE_OPENAI') {
            const host = new URL(endpoint).hostname.toLowerCase();
            if (!host.endsWith('.openai.azure.com') && !host.endsWith('.services.ai.azure.com')) {
              res.status(400).json({
                error: 'Endpoint Azure OpenAI deve terminar em .openai.azure.com ou .services.ai.azure.com.',
              });
              return;
            }
          }
        }

        const apiKeyPlain = String(body.apiKey || '').trim();
        const clientSecretPlain = String(body.clientSecret || '').trim();
        const apiKeyEnc = apiKeyPlain ? encryptSecret(apiKeyPlain) : null;
        const clientSecretEnc = clientSecretPlain ? encryptSecret(clientSecretPlain) : null;
        const isDefault = Boolean(body.isDefault);
        const id = makeId('aip');

        await withTransaction(async (client) => {
          if (isDefault) {
            await client.query(`UPDATE ai_provider_configs SET is_default = FALSE`);
          }
          await client.query(
            `INSERT INTO ai_provider_configs (
              id, name, mode, endpoint, deployment_name, embedding_deployment_name,
              api_version, auth_mode, tenant_id, client_id, api_key_enc, client_secret_enc,
              model_name, is_default, enabled, updated_by
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE,$15)`,
            [
              id,
              name,
              mode,
              endpoint,
              String(body.deploymentName || '').trim().slice(0, 120),
              String(body.embeddingDeploymentName || '').trim().slice(0, 120),
              String(body.apiVersion || '2024-10-21').trim().slice(0, 40),
              authMode,
              String(body.tenantId || '').trim().slice(0, 80),
              String(body.clientId || '').trim().slice(0, 80),
              apiKeyEnc,
              clientSecretEnc,
              String(body.modelName || '').trim().slice(0, 80),
              isDefault,
              req.user!.name,
            ]
          );
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'AI_PROVIDER_CRIADO',
              entityType: 'ai_provider_config',
              entityId: id,
              summary: `Provedor de IA "${name}" (${mode}) configurado com segredos criptografados em AES-256-GCM.`,
              after: { id, name, mode, endpoint, authMode, isDefault },
            },
            client
          );
        });

        res.status(201).json({ id, name, mode, isDefault });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao criar provedor de IA.';
        res.status(400).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/v1/ai-providers/:id/set-default',
    requireAuth,
    requireRoles(['SUPER_ADMIN']),
    async (req: AuthedRequest, res) => {
      try {
        await withTransaction(async (client) => {
          const check = await client.query<{ id: string; name: string }>(
            `SELECT id, name FROM ai_provider_configs WHERE id = $1 LIMIT 1`,
            [req.params.id]
          );
          if (check.rows.length === 0) {
            throw Object.assign(new Error('Provedor não encontrado.'), { statusCode: 404 });
          }
          await client.query(`UPDATE ai_provider_configs SET is_default = FALSE`);
          await client.query(`UPDATE ai_provider_configs SET is_default = TRUE, updated_at = NOW(), updated_by = $2 WHERE id = $1`, [
            req.params.id,
            req.user!.name,
          ]);
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'AI_PROVIDER_PADRAO_ALTERADO',
              entityType: 'ai_provider_config',
              entityId: req.params.id,
              summary: `Provedor padrão alterado para "${check.rows[0].name}".`,
            },
            client
          );
        });
        res.json({ ok: true });
      } catch (err) {
        const typed = err as Error & { statusCode?: number };
        res.status(typed.statusCode || 500).json({ error: typed.message });
      }
    }
  );

  app.post(
    '/api/v1/ai-providers/:id/test',
    requireAuth,
    requireRoles(['SUPER_ADMIN']),
    async (req: AuthedRequest, res) => {
      try {
        const rowRes = await query(`SELECT * FROM ai_provider_configs WHERE id = $1 LIMIT 1`, [req.params.id]);
        const row = rowRes.rows[0];
        if (!row) {
          res.status(404).json({ error: 'Provedor não encontrado.' });
          return;
        }
        const { decryptSecret } = await import('./security');
        const safeDec = (enc: unknown) => {
          if (typeof enc !== 'string' || !enc) return null;
          try {
            return decryptSecret(enc);
          } catch {
            return null;
          }
        };

        const testRes = await AIProviderRouter.testProviderConnection({
          id: String(row.id),
          name: String(row.name),
          mode: row.mode as AiProviderMode,
          endpoint: String(row.endpoint || ''),
          deploymentName: String(row.deployment_name || ''),
          embeddingDeploymentName: String(row.embedding_deployment_name || ''),
          apiVersion: String(row.api_version || '2024-10-21'),
          authMode: row.auth_mode as AiAuthMode,
          tenantId: String(row.tenant_id || ''),
          clientId: String(row.client_id || ''),
          apiKey: safeDec(row.api_key_enc),
          clientSecret: safeDec(row.client_secret_enc),
          modelName: String(row.model_name || ''),
        });

        await withTransaction(async (client) => {
          await client.query(
            `UPDATE ai_provider_configs
             SET last_test_status = $1, last_test_message = $2, last_test_at = NOW(), updated_at = NOW()
             WHERE id = $3`,
            [testRes.ok ? 'ok' : 'erro', testRes.message, req.params.id]
          );
          await recordAuditLog(
            {
              actorId: req.user!.id,
              actorName: req.user!.name,
              actorRole: req.user!.role,
              action: 'AI_PROVIDER_TESTADO',
              entityType: 'ai_provider_config',
              entityId: req.params.id,
              summary: `Teste de conexão "${row.name}": ${testRes.ok ? 'SUCESSO' : 'FALHA'} (${testRes.latencyMs}ms).`,
              after: testRes,
            },
            client
          );
        });

        res.json(testRes);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao testar provedor.';
        await query(
          `UPDATE ai_provider_configs SET last_test_status = 'erro', last_test_message = $1, last_test_at = NOW() WHERE id = $2`,
          [msg, req.params.id]
        ).catch(() => {});
        await recordAuditLog({
          actorId: req.user!.id,
          actorName: req.user!.name,
          actorRole: req.user!.role,
          action: 'AI_PROVIDER_TESTE_FALHOU',
          entityType: 'ai_provider_config',
          entityId: req.params.id,
          summary: `Teste de conexão falhou: ${msg}`,
        }).catch(() => {});
        res.status(502).json({ ok: false, message: msg });
      }
    }
  );

  app.delete(
    '/api/v1/ai-providers/:id',
    requireAuth,
    requireRoles(['SUPER_ADMIN']),
    async (req: AuthedRequest, res) => {
      try {
        const del = await query(`DELETE FROM ai_provider_configs WHERE id = $1 RETURNING name`, [req.params.id]);
        if (del.rows.length === 0) {
          res.status(404).json({ error: 'Provedor não encontrado.' });
          return;
        }
        await recordAuditLog({
          actorId: req.user!.id,
          actorName: req.user!.name,
          actorRole: req.user!.role,
          action: 'AI_PROVIDER_REMOVIDO',
          entityType: 'ai_provider_config',
          entityId: req.params.id,
          summary: `Provedor de IA "${del.rows[0].name}" removido.`,
        });
        res.json({ removed: req.params.id });
      } catch (err) {
        console.error('[AIProviders] Erro ao remover:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Erro ao remover provedor de IA.' });
      }
    }
  );

  // === SSO OIDC MICROSOFT ENTRA ID (CONFIGURÁVEL VIA .ENV) ===
  app.get('/api/v1/auth/entra/config', (_req, res) => {
    const cfg = getConfig();
    const enabled = Boolean(cfg.entraTenantId && cfg.entraClientId && cfg.entraClientSecret && cfg.entraRedirectUri);
    res.json({ enabled, tenantId: enabled ? cfg.entraTenantId : null });
  });

  app.get('/api/v1/auth/entra/login', (_req, res) => {
    const cfg = getConfig();
    if (!cfg.entraTenantId || !cfg.entraClientId || !cfg.entraRedirectUri) {
      res.status(503).json({ error: 'SSO Microsoft Entra ID não configurado neste ambiente (.env).' });
      return;
    }
    const state = crypto.randomBytes(24).toString('hex');
    const url = new URL(`https://login.microsoftonline.com/${encodeURIComponent(cfg.entraTenantId)}/oauth2/v2.0/authorize`);
    url.searchParams.set('client_id', cfg.entraClientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', cfg.entraRedirectUri);
    url.searchParams.set('response_mode', 'query');
    url.searchParams.set('scope', 'openid profile email GroupMember.Read.All');
    url.searchParams.set('state', state);
    res.redirect(url.toString());
  });

  app.get('/api/v1/auth/entra/callback', async (req, res) => {
    const cfg = getConfig();
    const code = String(req.query.code || '');
    if (!code || !cfg.entraTenantId || !cfg.entraClientId || !cfg.entraClientSecret || !cfg.entraRedirectUri) {
      res.status(400).json({ error: 'Parâmetros OIDC Entra ID ausentes ou SSO não configurado.' });
      return;
    }
    try {
      const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(cfg.entraTenantId)}/oauth2/v2.0/token`;
      const resp = await fetch(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cfg.entraClientId,
          client_secret: cfg.entraClientSecret,
          code,
          redirect_uri: cfg.entraRedirectUri,
          grant_type: 'authorization_code',
          scope: 'openid profile email',
        }).toString(),
      });
      if (!resp.ok) {
        res.status(401).json({ error: 'Falha ao trocar authorization_code no Entra ID.' });
        return;
      }
      const data = (await resp.json()) as { id_token?: string };
      if (!data.id_token) {
        res.status(401).json({ error: 'id_token ausente na resposta do Entra ID.' });
        return;
      }
      const payloadB64 = data.id_token.split('.')[1] || '';
      const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
        sub?: string;
        oid?: string;
        name?: string;
        preferred_username?: string;
        email?: string;
        groups?: string[];
      };
      const email = String(claims.email || claims.preferred_username || '').toLowerCase().trim();
      const subject = String(claims.oid || claims.sub || '').trim();
      if (!email || !subject) {
        res.status(401).json({ error: 'Claims obrigatórios ausentes no id_token Entra ID.' });
        return;
      }

      const mappedRole = mapRoleFromEntraGroups(Array.isArray(claims.groups) ? claims.groups : []);
      const existing = await query<{
        id: string;
        name: string;
        email: string;
        role: UserRole;
        department: string;
        active: boolean;
      }>(`SELECT id, name, email, role, department, active FROM users WHERE external_subject = $1 OR lower(email) = lower($2) LIMIT 1`, [
        subject,
        email,
      ]);

      let user: AuthUser;
      if (existing.rows[0]) {
        const r = existing.rows[0];
        if (!r.active) {
          res.status(403).json({ error: 'Conta desativada pelo administrador.' });
          return;
        }
        user = { id: r.id, name: r.name, email: r.email, role: r.role, department: r.department, active: true };
      } else {
        const newId = makeId('usr');
        const displayName = String(claims.name || email.split('@')[0]).slice(0, 120);
        await query(
          `INSERT INTO users (id, name, email, password_hash, role, department, active, external_subject, identity_provider)
           VALUES ($1,$2,$3,'!ENTRA_OIDC!',$4,'Entra ID',TRUE,$5,'entra_id')`,
          [newId, displayName, email, mappedRole, subject]
        );
        user = { id: newId, name: displayName, email, role: mappedRole, department: 'Entra ID', active: true };
      }

      const pair = await issueTokenPair(user);
      res.json({ user, ...pair });
    } catch (err) {
      console.error('[EntraID] Erro callback:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Erro no processamento SSO Microsoft Entra ID.' });
    }
  });

  // === MICROSOFT 365 COPILOT API PLUGIN / DECLARATIVE AGENT ===
  app.get('/api/v1/copilot-plugin/manifest.json', (req, res) => {
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    res.json({
      schema_version: 'v2.2',
      name_for_human: 'NorMaQ',
      name_for_model: 'normaq_eto_intelligence',
      description_for_human:
        'Consulte status de projetos ETO, Biblioteca Normativa, Questões Recorrentes e impactos de revisões multi-ano.',
      description_for_model:
        'Plugin corporativo somente leitura para consultar projetos industriais ETO (Stage-Gates 1-7), normas técnicas vigentes, questões recorrentes homologadas e resumos de revisões plurianuais com impactos de prazo e custo.',
      auth: {
        type: 'oauth',
        authorization_type: 'bearer',
      },
      api: {
        type: 'openapi',
        url: `${baseUrl}/api/v1/copilot-plugin/openapi.json`,
      },
      capabilities: {
        conversation_starters: [
          { text: 'Qual o status e Gate atual dos projetos ativos?' },
          { text: 'Busque questões recorrentes sobre pintura ou END' },
          { text: 'Consulte o impacto acumulado de revisões do projeto' },
        ],
      },
    });
  });

  app.get('/api/v1/copilot-plugin/openapi.json', (req, res) => {
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'NorMaQ Microsoft 365 Copilot Plugin API',
        version: '1.0.0',
        description: 'Endpoints autenticados somente leitura (RBAC / Anti-IDOR) para integração com Microsoft 365 Copilot.',
      },
      servers: [{ url: baseUrl }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
      security: [{ bearerAuth: [] }],
      paths: {
        '/api/v1/copilot-plugin/projects': {
          get: {
            operationId: 'listProjectsStatus',
            summary: 'Lista status leve dos projetos ETO e Stage-Gate atual.',
            responses: { '200': { description: 'Lista de projetos acessíveis ao usuário.' } },
          },
        },
        '/api/v1/copilot-plugin/projects/{id}/revisions': {
          get: {
            operationId: 'getProjectRevisionsSummary',
            summary: 'Retorna resumo de revisões multi-ano e desvio acumulado de prazo/valor.',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: { '200': { description: 'Resumo plurianual de revisões.' } },
          },
        },
        '/api/v1/copilot-plugin/norms/search': {
          get: {
            operationId: 'searchNormativeLibrary',
            summary: 'Busca híbrida na Biblioteca Normativa global.',
            parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }],
            responses: { '200': { description: 'Cláusulas normativas relevantes.' } },
          },
        },
        '/api/v1/copilot-plugin/recurring/search': {
          get: {
            operationId: 'searchRecurringKnowledge',
            summary: 'Busca questões recorrentes homologadas na memória técnica global.',
            parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }],
            responses: { '200': { description: 'Cartões homologados encontrados.' } },
          },
        },
      },
    });
  });

  app.get('/api/v1/copilot-plugin/projects', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const admin = isGlobalAdmin(req.user!.role);
      const result = admin
        ? await query(
            `SELECT id, code, name, client_name as "clientName", sales_owner as "salesOwner",
                    current_stage as "currentStage", status_prazo as "statusPrazo",
                    revisions_count as "revisionsCount", commercial_value::float as "commercialValue",
                    currency, contracted_deadline as "contractedDeadline"
             FROM projects ORDER BY updated_at DESC LIMIT 50`
          )
        : await query(
            `SELECT p.id, p.code, p.name, p.client_name as "clientName", p.sales_owner as "salesOwner",
                    p.current_stage as "currentStage", p.status_prazo as "statusPrazo",
                    p.revisions_count as "revisionsCount", p.commercial_value::float as "commercialValue",
                    p.currency, p.contracted_deadline as "contractedDeadline"
             FROM projects p
             JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
             ORDER BY p.updated_at DESC LIMIT 50`,
            [req.user!.id]
          );
      res.json({ projects: result.rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao consultar projetos.' });
    }
  });

  app.get('/api/v1/copilot-plugin/projects/:id/revisions', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const allowed = await verifyProjectIdAccess(req.user!, req.params.id);
      if (!allowed) {
        res.status(403).json({ error: 'Sem permissão de acesso a este projeto.' });
        return;
      }
      const rows = await query(
        `SELECT year_number as "yearNumber", revision_label as "revisionLabel",
                impacto_tecnico as "impactoTecnico", impacto_prazo_dias as "impactoPrazoDias",
                impacto_financeiro_estimado::float as "impactoFinanceiroEstimado",
                currency, gera_aditivo_contratual as "geraAditivoContratual", assessed_at as "assessedAt"
         FROM revision_impact_assessments
         WHERE project_id = $1
         ORDER BY year_number ASC, assessed_at ASC`,
        [req.params.id]
      );
      const totalDays = rows.rows.reduce((s, r) => s + Number(r.impactoPrazoDias || 0), 0);
      const totalValue = rows.rows.reduce((s, r) => s + Number(r.impactoFinanceiroEstimado || 0), 0);
      res.json({
        projectId: req.params.id,
        totalRevisions: rows.rows.length,
        cumulativeDelayDays: totalDays,
        cumulativeFinancialImpact: Number(totalValue.toFixed(2)),
        revisions: rows.rows,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao consultar revisões.' });
    }
  });

  app.get('/api/v1/copilot-plugin/norms/search', requireAuth, async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (!q) {
        res.json({ results: [] });
        return;
      }
      const qVec = toPgVectorLiteral(computeDeterministicEmbedding(q));
      const rows = await query(
        `SELECT doc_code as "docCode", doc_version as "docVersion", clause_number as "clauseNumber",
                title, left(text, 400) as excerpt, page
         FROM clauses
         WHERE tsv @@ plainto_tsquery('portuguese', $1)
            OR lower(doc_code) LIKE lower($3)
            OR (embedding IS NOT NULL AND (1.0 - (embedding <=> $2::vector)) > 0.25)
         ORDER BY COALESCE(ts_rank_cd(tsv, plainto_tsquery('portuguese', $1)), 0) * 4.0 +
                  CASE WHEN embedding IS NOT NULL THEN (1.0 - (embedding <=> $2::vector)) * 3.0 ELSE 0 END DESC
         LIMIT 10`,
        [q, qVec, `%${q}%`]
      );
      res.json({ query: q, results: rows.rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro na busca normativa.' });
    }
  });

  app.get('/api/v1/copilot-plugin/recurring/search', requireAuth, async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (!q) {
        res.json({ results: [] });
        return;
      }
      const qVec = toPgVectorLiteral(computeDeterministicEmbedding(q));
      const rows = await query(
        `SELECT id, titulo, categoria, cliente_referencia as "clienteReferencia",
                normas_relacionadas as "normasRelacionadas", parecer_validado as "parecerValidado",
                impacto_tipico_prazo as "impactoTipicoPrazo", impacto_tipico_custo as "impactoTipicoCusto",
                vezes_reutilizado as "vezesReutilizado"
         FROM recurring_knowledge_cards
         WHERE status = 'HOMOLOGADO'
           AND (
             tsv @@ plainto_tsquery('portuguese', $1)
             OR lower(titulo) LIKE lower($3)
             OR (embedding IS NOT NULL AND (1.0 - (embedding <=> $2::vector)) > 0.25)
           )
         ORDER BY COALESCE(ts_rank_cd(tsv, plainto_tsquery('portuguese', $1)), 0) * 4.0 +
                  CASE WHEN embedding IS NOT NULL THEN (1.0 - (embedding <=> $2::vector)) * 3.0 ELSE 0 END DESC
         LIMIT 8`,
        [q, qVec, `%${q}%`]
      );
      res.json({ query: q, results: rows.rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro na busca recorrente.' });
    }
  });
}

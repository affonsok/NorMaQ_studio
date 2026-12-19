import { GoogleGenAI } from '@google/genai';
import type { AiAuthMode, AiProviderMode } from '../../types/platform';
import { getConfig } from '../../../server/config';
import { query } from '../../../server/db';
import { assertSafeExternalUrl, decryptSecret, safeExternalFetch } from '../../../server/security';

export interface ResolvedAiProvider {
  id: string;
  name: string;
  mode: AiProviderMode;
  endpoint: string;
  deploymentName: string;
  embeddingDeploymentName: string;
  apiVersion: string;
  authMode: AiAuthMode;
  tenantId: string;
  clientId: string;
  apiKey: string | null;
  clientSecret: string | null;
  modelName: string;
}

export interface EnrichmentCandidate {
  index: number;
  status: string;
  text: string;
  normCode: string | null;
  normVersion: string | null;
}

export interface EnrichedFindingSuggestion {
  index: number;
  justificativaTecnica: string;
  sugestaoCorrecao: string;
  citedNormCode?: string | null;
  citedNormVersion?: string | null;
  guardrailStatus: 'VERIFICADO' | 'REVISAO_HUMANA_OBRIGATORIA';
}

export interface AiRouterResult {
  providerUsed: string;
  modeUsed: AiProviderMode;
  enriched: EnrichedFindingSuggestion[];
  guardrailFlags: number;
}

function isAllowedAzureHost(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h.endsWith('.openai.azure.com') || h.endsWith('.services.ai.azure.com');
  } catch {
    return false;
  }
}

async function fetchEntraAccessToken(params: {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  scope: string;
}): Promise<string> {
  if (!params.tenantId || !params.clientId || !params.clientSecret) {
    throw new Error('Credenciais Entra ID incompletas (tenant_id, client_id e client_secret obrigatórios).');
  }
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(params.tenantId)}/oauth2/v2.0/token`;
  await assertSafeExternalUrl(tokenUrl);

  const body = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    scope: params.scope,
    grant_type: 'client_credentials',
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const resp = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`Falha OAuth2 Entra ID (HTTP ${resp.status}): ${txt.slice(0, 180)}`);
    }
    const data = (await resp.json()) as { access_token?: string };
    if (!data.access_token) throw new Error('Token OAuth2 Entra ID não retornado.');
    return data.access_token;
  } finally {
    clearTimeout(timer);
  }
}

async function postExternalJson(
  rawUrl: string,
  headers: Record<string, string>,
  payload: unknown,
  timeoutMs = 15_000
): Promise<{ status: number; json: unknown; rawText: string }> {
  const validated = await assertSafeExternalUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(validated.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: controller.signal,
    });
    const rawText = await resp.text();
    let json: unknown = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      json = null;
    }
    return { status: resp.status, json, rawText };
  } finally {
    clearTimeout(timer);
  }
}

function safeDecrypt(enc: string | null | undefined): string | null {
  if (!enc) return null;
  try {
    return decryptSecret(enc);
  } catch {
    return null;
  }
}

function extractJsonArray(rawText: string): Array<{
  index: number;
  justificativaTecnica: string;
  sugestaoCorrecao: string;
  citedNormCode?: string;
  citedNormVersion?: string;
}> {
  const cleaned = rawText.trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const parsed = JSON.parse(candidate) as unknown;
  if (Array.isArray(parsed)) {
    return parsed as Array<{
      index: number;
      justificativaTecnica: string;
      sugestaoCorrecao: string;
      citedNormCode?: string;
      citedNormVersion?: string;
    }>;
  }
  if (parsed && typeof parsed === 'object' && 'items' in parsed && Array.isArray((parsed as { items: unknown }).items)) {
    return (parsed as { items: Array<{
      index: number;
      justificativaTecnica: string;
      sugestaoCorrecao: string;
      citedNormCode?: string;
      citedNormVersion?: string;
    }> }).items;
  }
  return [];
}

/**
 * Validador Determinístico Pós-LLM obrigatório:
 * Verifica no PostgreSQL se qualquer norma/versão citada pela IA realmente existe na Biblioteca Normativa.
 * Caso contrário (ou se a resposta não puder ser verificada), marca como REVISAO_HUMANA_OBRIGATORIA.
 */
async function validateAgainstNormativeDb(
  suggestions: Array<{
    index: number;
    justificativaTecnica: string;
    sugestaoCorrecao: string;
    citedNormCode?: string;
    citedNormVersion?: string;
  }>,
  originals: EnrichmentCandidate[]
): Promise<{ validated: EnrichedFindingSuggestion[]; guardrailFlags: number }> {
  const origByIdx = new Map(originals.map((o) => [o.index, o]));
  const docRes = await query<{ code: string; version: string }>(
    `SELECT upper(code) as code, version FROM documents WHERE is_reference = TRUE`
  );
  const validCodes = new Set(docRes.rows.map((d) => d.code));
  const validCodeVersions = new Set(docRes.rows.map((d) => `${d.code}::${d.version.toLowerCase().trim()}`));

  let guardrailFlags = 0;
  const validated: EnrichedFindingSuggestion[] = [];

  for (const s of suggestions) {
    const orig = origByIdx.get(Number(s.index));
    if (!orig) continue;

    const citedCode = String(s.citedNormCode || orig.normCode || '').trim().toUpperCase();
    const citedVer = String(s.citedNormVersion || orig.normVersion || '').trim().toLowerCase();

    let ok = true;
    if (citedCode && !validCodes.has(citedCode)) {
      ok = false;
    } else if (citedCode && citedVer && !validCodeVersions.has(`${citedCode}::${citedVer}`)) {
      ok = false;
    }

    if (!ok) {
      guardrailFlags += 1;
      validated.push({
        index: Number(s.index),
        justificativaTecnica:
          `[REVISAO_HUMANA_OBRIGATORIA] A sugestão de IA referenciou "${citedCode}${citedVer ? ` ${citedVer}` : ''}", não confirmada no banco normativo. Revisão humana obrigatória. Sugestão original: ${String(s.justificativaTecnica || '').slice(0, 600)}`,
        sugestaoCorrecao: String(s.sugestaoCorrecao || '').slice(0, 800),
        citedNormCode: citedCode || null,
        citedNormVersion: s.citedNormVersion || null,
        guardrailStatus: 'REVISAO_HUMANA_OBRIGATORIA',
      });
    } else {
      validated.push({
        index: Number(s.index),
        justificativaTecnica: String(s.justificativaTecnica || '').slice(0, 1200),
        sugestaoCorrecao: String(s.sugestaoCorrecao || '').slice(0, 1000),
        citedNormCode: citedCode || null,
        citedNormVersion: s.citedNormVersion || null,
        guardrailStatus: 'VERIFICADO',
      });
    }
  }

  return { validated, guardrailFlags };
}

export class AIProviderRouter {
  /**
   * Resolve o provedor efetivo: override do projeto -> padrão global do banco -> variáveis .env -> DETERMINISTIC_ONLY.
   */
  static async resolveProvider(projectId?: string | null): Promise<ResolvedAiProvider> {
    let configId: string | null = null;
    if (projectId) {
      const pRes = await query<{ ai_provider_override_id: string | null }>(
        `SELECT ai_provider_override_id FROM projects WHERE id = $1 LIMIT 1`,
        [projectId]
      );
      configId = pRes.rows[0]?.ai_provider_override_id || null;
    }

    const rowRes = configId
      ? await query(`SELECT * FROM ai_provider_configs WHERE id = $1 AND enabled = TRUE LIMIT 1`, [configId])
      : await query(
          `SELECT * FROM ai_provider_configs WHERE is_default = TRUE AND enabled = TRUE ORDER BY updated_at DESC LIMIT 1`
        );

    const row = rowRes.rows[0];
    if (row) {
      return {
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
        apiKey: safeDecrypt(row.api_key_enc as string | null),
        clientSecret: safeDecrypt(row.client_secret_enc as string | null),
        modelName: String(row.model_name || ''),
      };
    }

    // Fallback para variáveis de ambiente explícitas
    const cfg = getConfig();
    if (cfg.azureOpenaiEndpoint && cfg.azureOpenaiDeployment && cfg.azureOpenaiApiKey) {
      return {
        id: 'env:azure_openai',
        name: 'Azure OpenAI (.env)',
        mode: 'AZURE_OPENAI',
        endpoint: cfg.azureOpenaiEndpoint,
        deploymentName: cfg.azureOpenaiDeployment,
        embeddingDeploymentName: cfg.azureOpenaiEmbeddingDeployment || '',
        apiVersion: cfg.azureOpenaiApiVersion,
        authMode: 'api_key',
        tenantId: cfg.entraTenantId || '',
        clientId: cfg.entraClientId || '',
        apiKey: cfg.azureOpenaiApiKey,
        clientSecret: cfg.entraClientSecret,
        modelName: cfg.azureOpenaiDeployment,
      };
    }

    if (cfg.geminiApiKey) {
      return {
        id: 'env:gemini',
        name: 'Gemini (.env)',
        mode: 'GEMINI',
        endpoint: '',
        deploymentName: '',
        embeddingDeploymentName: '',
        apiVersion: '',
        authMode: 'api_key',
        tenantId: '',
        clientId: '',
        apiKey: cfg.geminiApiKey,
        clientSecret: null,
        modelName: 'gemini-helium',
      };
    }

    return {
      id: 'system:deterministic',
      name: 'Somente Motor Determinístico',
      mode: 'DETERMINISTIC_ONLY',
      endpoint: '',
      deploymentName: '',
      embeddingDeploymentName: '',
      apiVersion: '',
      authMode: 'none',
      tenantId: '',
      clientId: '',
      apiKey: null,
      clientSecret: null,
      modelName: 'deterministic',
    };
  }

  static async testProviderConnection(provider: ResolvedAiProvider): Promise<{
    ok: boolean;
    message: string;
    latencyMs: number;
  }> {
    const start = Date.now();
    if (provider.mode === 'DETERMINISTIC_ONLY') {
      return {
        ok: true,
        message: 'Motor determinístico local ativo (sem dependência de LLM externa).',
        latencyMs: Date.now() - start,
      };
    }

    if (provider.mode === 'AZURE_OPENAI') {
      if (!isAllowedAzureHost(provider.endpoint)) {
        throw new Error(
          'Endpoint Azure OpenAI inválido. Deve usar HTTPS em *.openai.azure.com ou *.services.ai.azure.com.'
        );
      }
      if (!provider.deploymentName) {
        throw new Error('deployment_name obrigatório para Azure OpenAI.');
      }
      const headers: Record<string, string> = {};
      if (provider.authMode === 'entra_client_credentials') {
        const token = await fetchEntraAccessToken({
          tenantId: provider.tenantId,
          clientId: provider.clientId,
          clientSecret: provider.clientSecret || '',
          scope: 'https://cognitiveservices.azure.com/.default',
        });
        headers.Authorization = `Bearer ${token}`;
      } else if (provider.apiKey) {
        headers['api-key'] = provider.apiKey;
      } else {
        throw new Error('Informe API Key ou credenciais Entra ID para testar Azure OpenAI.');
      }

      const base = provider.endpoint.replace(/\/+$/, '');
      const url = `${base}/openai/deployments/${encodeURIComponent(provider.deploymentName)}/chat/completions?api-version=${encodeURIComponent(provider.apiVersion || '2024-10-21')}`;
      const res = await postExternalJson(url, headers, {
        messages: [{ role: 'user', content: 'Responda apenas OK.' }],
        max_tokens: 5,
        temperature: 0,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Azure OpenAI retornou HTTP ${res.status}: ${res.rawText.slice(0, 180)}`);
      }
      return {
        ok: true,
        message: `Conexão Azure OpenAI verificada (${provider.deploymentName}, HTTP ${res.status}).`,
        latencyMs: Date.now() - start,
      };
    }

    if (provider.mode === 'COPILOT_STUDIO') {
      if (!provider.endpoint) {
        throw new Error('Informe o Token Endpoint do Copilot Studio ou endpoint Direct Line 3.0.');
      }
      await assertSafeExternalUrl(provider.endpoint);
      const headers: Record<string, string> = {};
      if (provider.authMode === 'direct_line_secret') {
        if (!provider.apiKey) throw new Error('Direct Line Secret não configurada.');
        headers.Authorization = `Bearer ${provider.apiKey}`;
        const res = await postExternalJson(
          'https://directline.botframework.com/v3/directline/tokens/generate',
          headers,
          {},
          10_000
        );
        if (res.status < 200 || res.status >= 300) {
          throw new Error(`Direct Line 3.0 retornou HTTP ${res.status}: ${res.rawText.slice(0, 180)}`);
        }
      } else {
        if (provider.authMode === 'entra_client_credentials') {
          const token = await fetchEntraAccessToken({
            tenantId: provider.tenantId,
            clientId: provider.clientId,
            clientSecret: provider.clientSecret || '',
            scope: 'https://api.powerplatform.com/.default',
          });
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await safeExternalFetch(provider.endpoint, { headers, timeoutMs: 10_000 });
        if (res.status < 200 || res.status >= 300) {
          throw new Error(`Copilot Studio Token Endpoint retornou HTTP ${res.status}.`);
        }
      }
      return {
        ok: true,
        message: 'Conexão Microsoft Copilot Studio / Direct Line verificada com sucesso.',
        latencyMs: Date.now() - start,
      };
    }

    if (provider.mode === 'GEMINI') {
      const apiKey = provider.apiKey || getConfig().geminiApiKey;
      if (!apiKey) throw new Error('Chave API Gemini não configurada.');
      const ai = new GoogleGenAI({ apiKey });
      const resp = await ai.interactions.create({
        model: provider.modelName || 'gemini-helium',
        input: 'Responda apenas OK.',
        store: false,
      });
      return {
        ok: Boolean(resp.output_text),
        message: `Conexão Gemini verificada (${provider.modelName || 'gemini-helium'}).`,
        latencyMs: Date.now() - start,
      };
    }

    if (provider.mode === 'OPENAI_COMPATIBLE') {
      if (!provider.endpoint) throw new Error('Endpoint OpenAI-compatible obrigatório.');
      const base = provider.endpoint.replace(/\/+$/, '');
      const url = `${base}/chat/completions`;
      const headers: Record<string, string> = {};
      if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
      const res = await postExternalJson(url, headers, {
        model: provider.modelName || 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Responda apenas OK.' }],
        max_tokens: 5,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Endpoint OpenAI-compatible retornou HTTP ${res.status}: ${res.rawText.slice(0, 180)}`);
      }
      return {
        ok: true,
        message: `Conexão OpenAI-compatible verificada (${provider.modelName || 'default'}, HTTP ${res.status}).`,
        latencyMs: Date.now() - start,
      };
    }

    throw new Error(`Modo de provedor desconhecido: ${provider.mode}`);
  }

  static async enrichAuditFindings(
    projectId: string,
    candidates: EnrichmentCandidate[],
    options?: { forceProviderId?: string | null }
  ): Promise<AiRouterResult> {
    const provider = options?.forceProviderId
      ? await (async () => {
          const r = await query(`SELECT * FROM ai_provider_configs WHERE id = $1 AND enabled = TRUE LIMIT 1`, [
            options.forceProviderId,
          ]);
          const row = r.rows[0];
          if (!row) return AIProviderRouter.resolveProvider(projectId);
          return {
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
            apiKey: safeDecrypt(row.api_key_enc as string | null),
            clientSecret: safeDecrypt(row.client_secret_enc as string | null),
            modelName: String(row.model_name || ''),
          } satisfies ResolvedAiProvider;
        })()
      : await AIProviderRouter.resolveProvider(projectId);

    if (provider.mode === 'DETERMINISTIC_ONLY' || candidates.length === 0) {
      return {
        providerUsed: provider.name,
        modeUsed: 'DETERMINISTIC_ONLY',
        enriched: [],
        guardrailFlags: 0,
      };
    }

    const systemPrompt =
      'Você é um auditor sênior industrial ETO da plataforma NorMaQ. Analise os achados abaixo e melhore apenas justificativaTecnica e sugestaoCorrecao sem inventar normas inexistentes. Responda exclusivamente um array JSON contendo: index (number), justificativaTecnica (string), sugestaoCorrecao (string), citedNormCode (string opcional), citedNormVersion (string opcional).';

    let rawText = '';

    if (provider.mode === 'AZURE_OPENAI') {
      if (!isAllowedAzureHost(provider.endpoint)) {
        throw new Error('Endpoint Azure OpenAI fora do domínio permitido (*.openai.azure.com / *.services.ai.azure.com).');
      }
      const headers: Record<string, string> = {};
      if (provider.authMode === 'entra_client_credentials') {
        const token = await fetchEntraAccessToken({
          tenantId: provider.tenantId,
          clientId: provider.clientId,
          clientSecret: provider.clientSecret || '',
          scope: 'https://cognitiveservices.azure.com/.default',
        });
        headers.Authorization = `Bearer ${token}`;
      } else if (provider.apiKey) {
        headers['api-key'] = provider.apiKey;
      } else {
        throw new Error('Credencial Azure OpenAI ausente.');
      }
      const base = provider.endpoint.replace(/\/+$/, '');
      const url = `${base}/openai/deployments/${encodeURIComponent(provider.deploymentName)}/chat/completions?api-version=${encodeURIComponent(provider.apiVersion || '2024-10-21')}`;
      const res = await postExternalJson(url, headers, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(candidates) },
        ],
        temperature: 0.1,
        response_format: { type: 'json_object' },
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Azure OpenAI erro HTTP ${res.status}: ${res.rawText.slice(0, 180)}`);
      }
      const payload = res.json as { choices?: Array<{ message?: { content?: string } }> };
      rawText = payload?.choices?.[0]?.message?.content || '';
    } else if (provider.mode === 'COPILOT_STUDIO') {
      let directLineToken = provider.apiKey || '';
      if (provider.authMode === 'entra_client_credentials') {
        const entToken = await fetchEntraAccessToken({
          tenantId: provider.tenantId,
          clientId: provider.clientId,
          clientSecret: provider.clientSecret || '',
          scope: 'https://api.powerplatform.com/.default',
        });
        const tokRes = await safeExternalFetch(provider.endpoint, {
          headers: { Authorization: `Bearer ${entToken}` },
          timeoutMs: 10_000,
        });
        const tokJson = JSON.parse(tokRes.body.toString('utf-8')) as { token?: string };
        directLineToken = tokJson.token || '';
      } else if (provider.authMode === 'direct_line_secret' && provider.apiKey) {
        const gen = await postExternalJson(
          'https://directline.botframework.com/v3/directline/tokens/generate',
          { Authorization: `Bearer ${provider.apiKey}` },
          {},
          10_000
        );
        directLineToken = ((gen.json as { token?: string })?.token || '');
      }
      if (!directLineToken) {
        throw new Error('Não foi possível obter token Direct Line para Copilot Studio.');
      }
      const convRes = await postExternalJson(
        'https://directline.botframework.com/v3/directline/conversations',
        { Authorization: `Bearer ${directLineToken}` },
        {},
        10_000
      );
      const convId = (convRes.json as { conversationId?: string })?.conversationId;
      if (!convId) throw new Error('Falha ao iniciar conversa no Direct Line 3.0.');
      await postExternalJson(
        `https://directline.botframework.com/v3/directline/conversations/${encodeURIComponent(convId)}/activities`,
        { Authorization: `Bearer ${directLineToken}` },
        {
          type: 'message',
          from: { id: 'normaq-auditor' },
          text: `${systemPrompt}\n\n${JSON.stringify(candidates)}`,
        },
        15_000
      );
      const acts = await safeExternalFetch(
        `https://directline.botframework.com/v3/directline/conversations/${encodeURIComponent(convId)}/activities`,
        { headers: { Authorization: `Bearer ${directLineToken}` }, timeoutMs: 10_000 }
      );
      const actsJson = JSON.parse(acts.body.toString('utf-8')) as {
        activities?: Array<{ from?: { id?: string }; text?: string }>;
      };
      const botReplies = (actsJson.activities || []).filter((a) => a.from?.id !== 'normaq-auditor' && a.text);
      rawText = botReplies[botReplies.length - 1]?.text || '';
    } else if (provider.mode === 'GEMINI') {
      const apiKey = provider.apiKey || getConfig().geminiApiKey;
      if (!apiKey) throw new Error('GEMINI_API_KEY não configurada no servidor.');
      const ai = new GoogleGenAI({ apiKey });
      const interaction = await ai.interactions.create({
        model: provider.modelName || 'gemini-helium',
        system_instruction: systemPrompt,
        input: JSON.stringify(candidates),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                index: { type: 'number' },
                justificativaTecnica: { type: 'string' },
                sugestaoCorrecao: { type: 'string' },
                citedNormCode: { type: 'string' },
                citedNormVersion: { type: 'string' },
              },
              required: ['index', 'justificativaTecnica', 'sugestaoCorrecao'],
            },
          },
        },
      });
      rawText = interaction.output_text || '';
    } else if (provider.mode === 'OPENAI_COMPATIBLE') {
      const base = provider.endpoint.replace(/\/+$/, '');
      const headers: Record<string, string> = {};
      if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
      const res = await postExternalJson(`${base}/chat/completions`, headers, {
        model: provider.modelName || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(candidates) },
        ],
        temperature: 0.1,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`OpenAI-compatible erro HTTP ${res.status}: ${res.rawText.slice(0, 180)}`);
      }
      const payload = res.json as { choices?: Array<{ message?: { content?: string } }> };
      rawText = payload?.choices?.[0]?.message?.content || '';
    }

    let parsed: Array<{
      index: number;
      justificativaTecnica: string;
      sugestaoCorrecao: string;
      citedNormCode?: string;
      citedNormVersion?: string;
    }> = [];
    if (rawText.trim()) {
      try {
        parsed = extractJsonArray(rawText);
      } catch {
        // Fallback seguro: marca revisão humana se a resposta da LLM não vier em JSON válido
        return {
          providerUsed: provider.name,
          modeUsed: provider.mode,
          guardrailFlags: candidates.length,
          enriched: candidates.map((c) => ({
            index: c.index,
            justificativaTecnica: `[REVISAO_HUMANA_OBRIGATORIA] Resposta do provedor "${provider.name}" não retornou JSON estruturado verificável.`,
            sugestaoCorrecao: 'Validar manualmente contra a cláusula normativa de referência.',
            guardrailStatus: 'REVISAO_HUMANA_OBRIGATORIA',
          })),
        };
      }
    }

    const { validated, guardrailFlags } = await validateAgainstNormativeDb(parsed, candidates);
    return {
      providerUsed: provider.name,
      modeUsed: provider.mode,
      enriched: validated,
      guardrailFlags,
    };
  }
}

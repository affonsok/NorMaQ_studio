import { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, ExternalLink, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import type { AiAuthMode, AiProviderConfig, AiProviderMode, AuthUser } from '../../types/platform';
import { platformApi } from '../../utils/platformApi';

interface AiProvidersAdminPanelProps {
  currentUser: AuthUser;
}

const MODE_LABELS: Record<AiProviderMode, string> = {
  DETERMINISTIC_ONLY: 'Somente Motor Determinístico (Offline)',
  AZURE_OPENAI: 'Azure OpenAI (Corporativo)',
  COPILOT_STUDIO: 'Microsoft Copilot Studio (Direct Line)',
  GEMINI: 'Google Gemini API',
  OPENAI_COMPATIBLE: 'OpenAI-Compatible (Self-Hosted / Gateway)',
};

export function AiProvidersAdminPanel({ currentUser }: AiProvidersAdminPanelProps) {
  const [providers, setProviders] = useState<AiProviderConfig[]>([]);
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<AiProviderMode>('AZURE_OPENAI');
  const [endpoint, setEndpoint] = useState('');
  const [deploymentName, setDeploymentName] = useState('');
  const [embeddingDeploymentName, setEmbeddingDeploymentName] = useState('');
  const [apiVersion, setApiVersion] = useState('2024-10-21');
  const [authMode, setAuthMode] = useState<AiAuthMode>('api_key');
  const [tenantId, setTenantId] = useState('');
  const [clientId, setClientId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [modelName, setModelName] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const isAdmin = currentUser.role === 'SUPER_ADMIN';

  const loadProviders = () => {
    platformApi.listAiProviders().then(setProviders).catch(() => setProviders([]));
  };

  useEffect(() => {
    loadProviders();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await platformApi.createAiProvider({
        name,
        mode,
        endpoint,
        deploymentName,
        embeddingDeploymentName,
        apiVersion,
        authMode,
        tenantId,
        clientId,
        apiKey: apiKey || undefined,
        clientSecret: clientSecret || undefined,
        modelName,
        isDefault,
      });
      setName('');
      setEndpoint('');
      setDeploymentName('');
      setEmbeddingDeploymentName('');
      setTenantId('');
      setClientId('');
      setApiKey('');
      setClientSecret('');
      setModelName('');
      setIsDefault(false);
      setNewOpen(false);
      loadProviders();
      setFeedback({ kind: 'ok', text: 'Provedor salvo com segredos criptografados em AES-256-GCM.' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Erro ao cadastrar provedor.' });
    }
  };

  const handleSetDefault = async (id: string) => {
    try {
      await platformApi.setDefaultAiProvider(id);
      loadProviders();
      setFeedback({ kind: 'ok', text: 'Provedor padrão atualizado.' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Erro ao definir padrão.' });
    }
  };

  const handleTest = async (id: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await platformApi.testAiProvider(id);
      loadProviders();
      setFeedback({
        kind: res.ok ? 'ok' : 'err',
        text: `Teste real (${res.latencyMs}ms): ${res.message}`,
      });
    } catch (err) {
      loadProviders();
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Falha no teste de conexão.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await platformApi.deleteAiProvider(id);
      loadProviders();
      setFeedback({ kind: 'ok', text: 'Provedor removido.' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Erro ao remover provedor.' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-line bg-surface p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">Provedores de IA & Microsoft Copilot</h2>
          <p className="text-xs text-ink-muted">
            Roteador agnóstico com validador determinístico pós-LLM. Segredos nunca retornam ao navegador (AES-256-GCM).
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setNewOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            Adicionar Provedor
          </button>
        )}
      </div>

      {/* Plugin Microsoft 365 Copilot */}
      <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-4 text-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-semibold text-ink flex items-center gap-1.5">
            <Cpu className="h-4 w-4 text-accent" />
            Plugin Corporativo Microsoft 365 Copilot (Somente Leitura)
          </div>
          <p className="text-[11px] text-ink-secondary mt-0.5">
            Conecte o Microsoft 365 Copilot ou Copilot Studio usando o manifesto e a especificação OpenAPI 3.1 autenticada via JWT.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href="/api/v1/copilot-plugin/manifest.json"
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded border border-blue-300 bg-white px-2.5 font-mono text-[11px] text-accent hover:bg-blue-50"
          >
            manifest.json <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href="/api/v1/copilot-plugin/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded border border-blue-300 bg-white px-2.5 font-mono text-[11px] text-accent hover:bg-blue-50"
          >
            openapi.json <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-md border px-3 py-2 text-xs ${
            feedback.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-danger'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {newOpen && isAdmin && (
        <form onSubmit={handleCreate} className="rounded-lg border border-line bg-surface p-4 space-y-3 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <input
              type="text"
              required
              placeholder="Nome (ex.: Azure OpenAI Produção)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5"
            />
            <select
              value={mode}
              onChange={(e) => {
                const m = e.target.value as AiProviderMode;
                setMode(m);
                if (m === 'COPILOT_STUDIO') setAuthMode('direct_line_secret');
                else if (m === 'DETERMINISTIC_ONLY') setAuthMode('none');
                else setAuthMode('api_key');
              }}
              className="h-9 rounded border border-line-strong bg-canvas px-2"
            >
              {(Object.keys(MODE_LABELS) as AiProviderMode[]).map((m) => (
                <option key={m} value={m}>
                  {MODE_LABELS[m]}
                </option>
              ))}
            </select>
            <select
              value={authMode}
              onChange={(e) => setAuthMode(e.target.value as AiAuthMode)}
              className="h-9 rounded border border-line-strong bg-canvas px-2"
            >
              <option value="none">Sem Autenticação</option>
              <option value="api_key">API Key</option>
              <option value="entra_client_credentials">Microsoft Entra ID (Client Credentials)</option>
              <option value="direct_line_secret">Direct Line Secret (Copilot Studio)</option>
            </select>
          </div>

          {mode !== 'DETERMINISTIC_ONLY' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <input
                type="url"
                placeholder="Endpoint HTTPS (ex.: https://org.openai.azure.com)"
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2.5 font-mono"
              />
              <input
                type="text"
                placeholder="Deployment / Modelo (ex.: gpt-4o)"
                value={mode === 'AZURE_OPENAI' ? deploymentName : modelName}
                onChange={(e) =>
                  mode === 'AZURE_OPENAI' ? setDeploymentName(e.target.value) : setModelName(e.target.value)
                }
                className="h-9 rounded border border-line-strong bg-canvas px-2.5 font-mono"
              />
            </div>
          )}

          {mode === 'AZURE_OPENAI' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder="Deployment de Embeddings (opcional)"
                value={embeddingDeploymentName}
                onChange={(e) => setEmbeddingDeploymentName(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2.5 font-mono"
              />
              <input
                type="text"
                placeholder="API Version (2024-10-21)"
                value={apiVersion}
                onChange={(e) => setApiVersion(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2.5 font-mono"
              />
            </div>
          )}

          {authMode === 'entra_client_credentials' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <input
                type="text"
                placeholder="Tenant ID"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2.5 font-mono"
              />
              <input
                type="text"
                placeholder="Client ID"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2.5 font-mono"
              />
              <input
                type="password"
                placeholder="Client Secret (criptografado no servidor)"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2.5"
              />
            </div>
          )}

          {(authMode === 'api_key' || authMode === 'direct_line_secret') && (
            <input
              type="password"
              placeholder={
                authMode === 'direct_line_secret'
                  ? 'Direct Line Secret (AES-256-GCM)'
                  : 'API Key (armazenada apenas criptografada no servidor)'
              }
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="h-9 w-full rounded border border-line-strong bg-canvas px-2.5"
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-ink-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="rounded border-line-strong"
              />
              Definir como provedor padrão global
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="h-8 rounded border border-line px-3 text-ink-secondary"
              >
                Cancelar
              </button>
              <button type="submit" className="h-8 rounded bg-accent px-4 font-medium text-white">
                Salvar Provedor
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="space-y-2.5">
        {providers.length === 0 ? (
          <div className="rounded-lg border border-line bg-surface p-8 text-center text-xs text-ink-muted">
            Nenhum provedor customizado cadastrado. O sistema operará em modo determinístico offline ou pelas variáveis do `.env`.
          </div>
        ) : (
          providers.map((p) => (
            <div key={p.id} className="rounded-lg border border-line bg-surface p-4 text-xs flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm text-ink">{p.name}</span>
                  <span className="rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                    {p.mode}
                  </span>
                  {p.isDefault && (
                    <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3 w-3" /> PADRÃO
                    </span>
                  )}
                </div>
                <div className="font-mono text-[11px] text-ink-muted truncate">
                  {p.endpoint || 'Local / Sem endpoint'} · Auth: {p.authMode}
                  {p.deploymentName || p.modelName ? ` · ${p.deploymentName || p.modelName}` : ''}
                  {p.hasApiKey ? ' · API Key salva' : ''}
                  {p.hasClientSecret ? ' · Client Secret salvo' : ''}
                </div>
                {p.lastTestMessage && (
                  <div
                    className={`text-[11px] ${
                      p.lastTestStatus === 'ok' ? 'text-emerald-700' : 'text-danger'
                    }`}
                  >
                    Último teste: {p.lastTestMessage}
                  </div>
                )}
              </div>

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => handleTest(p.id)}
                    className="inline-flex h-8 items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-medium text-accent hover:bg-blue-100 disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {busyId === p.id ? 'Testando…' : 'Testar Conexão Real'}
                  </button>
                  {!p.isDefault && (
                    <button
                      type="button"
                      onClick={() => handleSetDefault(p.id)}
                      className="h-8 rounded border border-line-strong bg-surface px-2.5 text-[11px] font-medium text-ink hover:bg-canvas"
                    >
                      Definir Padrão
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDelete(p.id)}
                    aria-label={`Remover ${p.name}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-line text-danger hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

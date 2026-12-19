import { useEffect, useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { platformApi } from '../../utils/platformApi';

interface LoginViewProps {
  onLogin: (email: string, password: string) => Promise<void>;
  externalError?: string | null;
}

export function LoginView({ onLogin, externalError }: LoginViewProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entraEnabled, setEntraEnabled] = useState(false);

  useEffect(() => {
    platformApi
      .getEntraConfig()
      .then((cfg) => setEntraEnabled(Boolean(cfg.enabled)))
      .catch(() => setEntraEnabled(false));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onLogin(email.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Credenciais inválidas ou servidor indisponível.');
    } finally {
      setBusy(false);
    }
  };

  const displayError = error || externalError;

  return (
    <div className="min-h-screen flex items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-md rounded-xl border border-line bg-surface shadow-sm overflow-hidden">
        <div className="border-b border-line bg-slate-950 px-6 py-5 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent">
              <ShieldCheck className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight">NorMaQ</h1>
              <p className="text-[11px] text-slate-300">
                Inteligência Normativa, Auditoria & Ciclo de Vida de Requisitos
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-ink">Acesso Corporativo</h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Entre com sua conta institucional provisionada pelo administrador do sistema.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="login-email" className="block text-[11px] font-medium text-ink-secondary mb-1">
                E-mail corporativo
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nome@empresa.com.br"
                className="h-10 w-full rounded-md border border-line-strong bg-canvas px-3 text-sm text-ink focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-[11px] font-medium text-ink-secondary mb-1">
                Senha
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••"
                className="h-10 w-full rounded-md border border-line-strong bg-canvas px-3 text-sm text-ink focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          {displayError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-danger">
              {displayError}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60 transition-colors"
          >
            <Lock className="h-4 w-4" />
            {busy ? 'Autenticando…' : 'Entrar'}
          </button>

          {entraEnabled && (
            <a
              href="/api/v1/auth/entra/login"
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-xs font-medium text-ink hover:bg-canvas transition-colors"
            >
              Entrar com Microsoft Entra ID (SSO)
            </a>
          )}

          <p className="text-[10px] text-center text-ink-muted pt-1">
            Sessão protegida por tokens revogáveis em memória. Nenhum dado é gravado no navegador.
          </p>
        </form>
      </div>
    </div>
  );
}

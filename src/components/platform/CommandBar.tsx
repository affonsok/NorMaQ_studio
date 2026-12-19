import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CheckCheck,
  ChevronDown,
  FolderClosed,
  Lock,
  LogOut,
  Search,
  X,
} from 'lucide-react';
import {
  ROLE_LABELS,
  type AuthUser,
  type PlatformAlert,
  type PlatformView,
  type ProjectSummary,
  type SearchHit,
} from '../../types/platform';
import { platformApi } from '../../utils/platformApi';
import { MobileMenuTrigger } from './AppRail';

interface CommandBarProps {
  activeProject: ProjectSummary | null;
  onCloseProject: () => void;
  alerts: PlatformAlert[];
  onRefreshAlerts: () => void;
  currentUser: AuthUser;
  onLogout: () => Promise<void>;
  onNavigateFromSearch: (view: PlatformView, hit: SearchHit) => void;
  onOpenMobileMenu: () => void;
}

const HIT_KIND_LABEL: Record<SearchHit['kind'], string> = {
  clausula: 'Cláusula',
  documento: 'Norma',
  requisito: 'Requisito',
  equipamento: 'BOM',
  moc: 'Desvio/MOC',
  recorrente: 'Recorrente',
};

const HIT_KIND_COLOR: Record<SearchHit['kind'], string> = {
  clausula: 'bg-blue-50 text-blue-700 border-blue-200',
  documento: 'bg-slate-100 text-slate-700 border-slate-200',
  requisito: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  equipamento: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  moc: 'bg-amber-50 text-amber-800 border-amber-200',
  recorrente: 'bg-purple-50 text-purple-800 border-purple-200',
};

export function CommandBar({
  activeProject,
  onCloseProject,
  alerts,
  onRefreshAlerts,
  currentUser,
  onLogout,
  onNavigateFromSearch,
  onOpenMobileMenu,
}: CommandBarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  const [alertsOpen, setAlertsOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const unreadCount = alerts.filter((a) => !a.read).length;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setAlertsOpen(false);
        setUserMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 40);
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchHits([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await platformApi.search(q);
        setSearchHits(res.hits);
      } catch {
        setSearchHits([]);
      } finally {
        setSearching(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery, searchOpen]);

  const handleMarkAllRead = async () => {
    await platformApi.markAllAlertsRead();
    onRefreshAlerts();
  };

  const handleSelectHit = (hit: SearchHit) => {
    setSearchOpen(false);
    setSearchQuery('');
    const target: PlatformView =
      hit.kind === 'recorrente'
        ? 'recorrentes'
        : hit.kind === 'clausula' || hit.kind === 'documento'
        ? 'biblioteca'
        : hit.kind === 'moc'
        ? 'moc'
        : 'requisitos';
    onNavigateFromSearch(target, hit);
  };

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-surface px-3 sm:px-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <MobileMenuTrigger onClick={onOpenMobileMenu} />

          {activeProject ? (
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-9 items-center gap-2 rounded-md border border-line-strong bg-canvas px-2.5 text-xs min-w-0">
                <span className="font-mono font-bold text-ink shrink-0">{activeProject.code}</span>
                <span className="hidden sm:inline text-ink-secondary truncate max-w-[180px]">
                  {activeProject.name}
                </span>
              </div>
              <button
                type="button"
                onClick={onCloseProject}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 text-[11px] font-medium text-ink-secondary hover:bg-canvas hover:text-ink"
              >
                <FolderClosed className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Fechar / Trocar Projeto</span>
              </button>
              {activeProject.activeBaselineName && (
                <div className="hidden xl:flex items-center gap-1.5 rounded border border-line bg-surface-muted px-2 py-1 text-[11px] font-mono text-ink-secondary">
                  <Lock className="h-3 w-3 text-accent" />
                  <span className="truncate max-w-[180px]">{activeProject.activeBaselineName}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs font-medium text-ink-secondary">
              Escopo Global · <span className="text-ink-muted">Nenhum projeto aberto</span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          data-testid="global-search-trigger"
          className="hidden md:flex h-9 w-full max-w-md items-center justify-between rounded-md border border-line bg-canvas px-3 text-xs text-ink-muted hover:border-line-strong hover:text-ink transition-colors"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span>Buscar norma, questão recorrente, requisito ou MOC…</span>
          </span>
          <kbd className="ml-2 shrink-0 rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
            Ctrl+K
          </kbd>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Buscar globalmente"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary hover:bg-surface-muted md:hidden"
          >
            <Search className="h-4 w-4" />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setAlertsOpen((v) => !v);
                setUserMenuOpen(false);
              }}
              aria-label="Alertas regulatórios"
              data-testid="alerts-button"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary hover:bg-surface-muted"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 font-mono text-[10px] font-semibold text-white tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            {alertsOpen && (
              <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-lg border border-line bg-surface shadow-lg z-40">
                <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
                  <span className="text-xs font-semibold text-ink">Alertas Normativos ({unreadCount})</span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                    >
                      <CheckCheck className="h-3.5 w-3.5" />
                      Marcar lidos
                    </button>
                  )}
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-line">
                  {alerts.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-ink-muted">Nenhum alerta pendente.</div>
                  ) : (
                    alerts.slice(0, 12).map((a) => (
                      <div key={a.id} className={`px-3 py-2.5 text-xs ${a.read ? 'bg-surface opacity-70' : 'bg-blue-50/40'}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-ink truncate">{a.title}</span>
                          <span className="shrink-0 font-mono text-[10px] text-ink-muted">{a.refCode}</span>
                        </div>
                        <p className="mt-1 text-[11px] text-ink-secondary leading-snug">{a.detail}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setUserMenuOpen((v) => !v);
                setAlertsOpen(false);
              }}
              data-testid="user-menu-button"
              className="flex h-9 items-center gap-2 rounded-md border border-line bg-surface px-2.5 text-left hover:bg-surface-muted"
            >
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 font-mono text-[10px] font-semibold text-white">
                {currentUser.name.slice(0, 2).toUpperCase()}
              </div>
              <div className="hidden sm:block leading-tight">
                <div className="text-[11px] font-semibold text-ink truncate max-w-[130px]">
                  {currentUser.name}
                </div>
                <div className="text-[10px] font-mono text-ink-muted truncate max-w-[130px]">
                  {ROLE_LABELS[currentUser.role] || currentUser.role}
                </div>
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-ink-muted hidden sm:block" />
            </button>

            {userMenuOpen && (
              <div className="absolute right-0 mt-2 w-64 rounded-lg border border-line bg-surface shadow-lg z-40">
                <div className="border-b border-line px-3 py-2.5">
                  <div className="text-xs font-semibold text-ink truncate">{currentUser.name}</div>
                  <div className="font-mono text-[10px] text-ink-muted truncate">{currentUser.email}</div>
                  <div className="mt-1.5 inline-block rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                    {ROLE_LABELS[currentUser.role] || currentUser.role} · {currentUser.department}
                  </div>
                </div>
                <div className="p-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setUserMenuOpen(false);
                      await onLogout();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-danger hover:bg-red-100"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Encerrar sessão
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 pt-16 px-4"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-2xl rounded-lg border border-line bg-surface shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
              <Search className="h-4 w-4 text-ink-muted shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ex.: NACE MR0175, 22 HRC, 15000 psi, ROV, API 6A, ANM..."
                className="flex-1 bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
                data-testid="global-search-input"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Fechar busca"
                className="rounded p-1 text-ink-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto divide-y divide-line">
              {searchQuery.trim().length < 2 ? (
                <div className="px-4 py-8 text-center text-xs text-ink-muted">
                  Busca híbrida PostgreSQL (tsvector + pgvector) em cláusulas, requisitos, BOM e MOCs.
                </div>
              ) : searching ? (
                <div className="px-4 py-8 text-center text-xs text-ink-muted">Pesquisando no índice normativo…</div>
              ) : searchHits.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-ink-muted">
                  Nenhum resultado encontrado para “{searchQuery}”.
                </div>
              ) : (
                searchHits.map((hit) => (
                  <button
                    key={`${hit.kind}-${hit.id}`}
                    type="button"
                    onClick={() => handleSelectHit(hit)}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-canvas transition-colors"
                  >
                    <span
                      className={`mt-0.5 shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${HIT_KIND_COLOR[hit.kind]}`}
                    >
                      {HIT_KIND_LABEL[hit.kind]}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-ink">{hit.code}</span>
                        {hit.docVersion && (
                          <span className="font-mono text-[10px] text-ink-muted">
                            {hit.docVersion}
                            {hit.page ? ` · p.${hit.page}` : ''}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-medium text-ink truncate mt-0.5">{hit.title}</div>
                      <div className="text-[11px] text-ink-secondary line-clamp-2 mt-0.5">{hit.snippet}</div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

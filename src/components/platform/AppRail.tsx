import {
  AlertTriangle,
  BookMarked,
  BookOpenCheck,
  Database,
  FileSearch2,
  FolderOpen,
  GitBranch,
  Layers,
  Menu,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { PlatformView } from '../../types/platform';

interface AppRailProps {
  activeView: PlatformView;
  hasActiveProject: boolean;
  activeProjectCode?: string | null;
  onSelect: (view: PlatformView) => void;
  openMocsCount: number;
  suspectCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const GLOBAL_ITEMS: Array<{
  id: PlatformView;
  label: string;
  shortDesc: string;
  icon: typeof Layers;
}> = [
  { id: 'projetos', label: 'Projetos', shortDesc: 'Pastas de Contratos ETO', icon: Layers },
  { id: 'fontes', label: 'Fontes & Conectores', shortDesc: 'Pastas, Sites e SharePoint', icon: Database },
  { id: 'recorrentes', label: 'Questões Recorrentes', shortDesc: 'Memória Técnica Global', icon: BookMarked },
  { id: 'governanca', label: 'Administração & IA', shortDesc: 'RBAC, Trilha e Copilot', icon: ShieldCheck },
];

const PROJECT_ITEMS: Array<{
  id: PlatformView;
  label: string;
  shortDesc: string;
  icon: typeof Layers;
}> = [
  { id: 'pasta_projeto', label: 'Subpastas do Projeto', shortDesc: '7 Diretórios S3', icon: FolderOpen },
  { id: 'auditoria', label: 'Estúdio de Auditoria', shortDesc: 'Técnico & Gate 2 / 3', icon: FileSearch2 },
  { id: 'biblioteca', label: 'Redline & Revisões', shortDesc: 'Multi-Ano (1–5) & Grafo', icon: BookOpenCheck },
  { id: 'requisitos', label: 'Requisitos & BOM', shortDesc: 'Matriz e Baselines', icon: GitBranch },
  { id: 'moc', label: 'Desvios, RNC & Gates', shortDesc: 'Concessões e Aditivos', icon: AlertTriangle },
];

export function AppRail({
  activeView,
  hasActiveProject,
  activeProjectCode,
  onSelect,
  openMocsCount,
  suspectCount,
  mobileOpen,
  onCloseMobile,
}: AppRailProps) {
  const renderItem = (item: (typeof GLOBAL_ITEMS)[number]) => {
    const Icon = item.icon;
    const active = activeView === item.id;
    const badge =
      item.id === 'moc' && openMocsCount > 0
        ? { count: openMocsCount, cls: 'bg-amber-500/20 text-amber-300 border-amber-500/30' }
        : item.id === 'requisitos' && suspectCount > 0
        ? { count: suspectCount, cls: 'bg-red-500/20 text-red-300 border-red-500/30' }
        : null;

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          onSelect(item.id);
          onCloseMobile();
        }}
        data-testid={`nav-${item.id}`}
        className={`group flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors ${
          active
            ? 'bg-blue-600/20 text-white border border-blue-500/40'
            : 'border border-transparent text-slate-300 hover:bg-slate-900 hover:text-white'
        }`}
      >
        <Icon
          className={`h-4 w-4 shrink-0 ${
            active ? 'text-blue-400' : 'text-slate-400 group-hover:text-slate-200'
          }`}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium leading-tight">{item.label}</div>
          <div className="truncate text-[10px] text-slate-400 leading-tight mt-0.5">{item.shortDesc}</div>
        </div>
        {badge && (
          <span
            className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${badge.cls}`}
          >
            {badge.count}
          </span>
        )}
      </button>
    );
  };

  const navContent = (
    <div className="flex h-full flex-col bg-slate-950 text-slate-200 select-none">
      {/* Brand mark */}
      <div className="flex h-14 items-center justify-between border-b border-slate-800/90 px-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-600 text-white font-mono text-xs font-bold tracking-tight">
            NM
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-semibold tracking-tight text-white truncate">
              NorMaQ
            </div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 truncate">
              Inteligência Normativa
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Navigation items */}
      <nav aria-label="Módulos principais" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        <div className="space-y-1">
          <div className="px-2 pb-1 text-[10px] font-mono uppercase tracking-wider text-slate-500">
            Escopo Global
          </div>
          {GLOBAL_ITEMS.map(renderItem)}
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between px-2 pb-1 text-[10px] font-mono uppercase tracking-wider text-slate-500">
            <span>Escopo Projeto</span>
            {activeProjectCode && (
              <span className="text-blue-400 truncate max-w-[90px]">{activeProjectCode}</span>
            )}
          </div>
          {hasActiveProject ? (
            PROJECT_ITEMS.map(renderItem)
          ) : (
            <div className="rounded-md border border-slate-800/80 bg-slate-900/50 px-2.5 py-2.5 text-[11px] text-slate-400 leading-snug">
              Abra uma pasta em <span className="text-slate-200 font-medium">Projetos</span> para carregar auditoria, revisões, BOM e desvios sob demanda.
            </div>
          )}
        </div>
      </nav>

      {/* Footer note */}
      <div className="border-t border-slate-800/90 px-4 py-3 text-[11px] text-slate-400">
        <div className="font-mono text-[10px] text-slate-400">Precedência Ativa</div>
        <div className="mt-1 leading-snug text-slate-300">
          ANP → N-Interna → JIP33 → API/ISO → Fornecedor
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col border-r border-slate-800">
        {navContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-64 max-w-[82vw] flex-col shadow-xl">{navContent}</aside>
        </div>
      )}
    </>
  );
}

export function MobileMenuTrigger({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Abrir navegação"
      className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary hover:bg-surface-muted lg:hidden"
    >
      <Menu className="h-4 w-4" />
    </button>
  );
}

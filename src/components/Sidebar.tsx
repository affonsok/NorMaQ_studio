import {
  FileDiff,
  FolderKanban,
  History,
  Layers,
  LayoutDashboard,
  MessageSquareWarning,
  PlusSquare,
  Settings,
  X,
} from 'lucide-react';
import type { AppView } from '../types/audit';

interface SidebarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  openActionsCount: number;
  casesCount: number;
  bomCount: number;
  logCount: number;
  operatorName?: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: AppView;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'visao_geral', label: 'Visão geral', icon: LayoutDashboard },
  { id: 'projetos', label: 'Projetos & TDP', icon: FolderKanban },
  { id: 'comparador', label: 'Comparador', icon: FileDiff },
  { id: 'materiais', label: 'Materiais (NM)', icon: Layers },
  { id: 'tq_rnc', label: 'TQ, RNC & Adicionais', icon: MessageSquareWarning },
  { id: 'log_auditoria', label: 'Log de auditoria', icon: History },
  { id: 'nova_auditoria', label: 'Nova análise', icon: PlusSquare },
  { id: 'configuracoes', label: 'Configurações', icon: Settings },
];

export function Sidebar({
  activeView,
  onSelectView,
  openActionsCount,
  casesCount,
  bomCount,
  logCount,
  operatorName = 'Maria Gestora',
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const renderContent = (isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full bg-white border-r border-[#E2E6EC]">
      <div className="h-14 px-5 flex items-center justify-between border-b border-[#E2E6EC]">
        <button
          type="button"
          onClick={() => {
            onSelectView('visao_geral');
            onCloseMobile();
          }}
          className="font-display text-[17px] font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4"
        >
          Confronto
        </button>
        {isMobileDrawer && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Fechar menu"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Navegação principal">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          const count =
            item.id === 'tq_rnc'
              ? openActionsCount
              : item.id === 'projetos'
                ? casesCount
                : item.id === 'materiais'
                  ? bomCount
                  : item.id === 'log_auditoria'
                    ? logCount
                    : undefined;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectView(item.id);
                onCloseMobile();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-md text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-[#EEF2FF] text-[#1D4ED8] font-medium'
                  : 'text-[#334155] hover:bg-[#F1F3F6] hover:text-[#0F172A]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#1D4ED8]' : 'text-[#64748B]'}`}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof count === 'number' && (
                <span
                  className={`font-mono text-xs tabular-nums ${
                    item.id === 'tq_rnc' && count > 0
                      ? 'text-[#B91C1C] font-semibold'
                      : 'text-[#64748B]'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-4 border-t border-[#E2E6EC]">
        <div className="flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-full bg-[#0F172A] text-white flex items-center justify-center text-xs font-semibold shrink-0"
            aria-hidden="true"
          >
            {operatorName
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((p) => p[0]?.toUpperCase() || '')
              .join('') || 'MG'}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium text-[#0F172A] truncate">{operatorName}</p>
            <p className="text-xs text-[#64748B] truncate">Materiais · Tequali</p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {renderContent(false)}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-full z-50">
            {renderContent(true)}
          </aside>
        </div>
      )}
    </>
  );
}

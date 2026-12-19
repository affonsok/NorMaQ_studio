import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  FolderInput,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { type ChangeEvent, useRef, useState } from 'react';
import type {
  AuditCase,
  DealStatus,
  HotFolderProject,
  HotFolderStatusResponse,
} from '../types/audit';
import {
  filterCases,
  formatDateBR,
  formatNumberBR,
  getCaseMetrics,
} from '../utils/auditMetrics';
import {
  getHotFolderProjectSyncState,
  getRoleLabel,
} from '../utils/hotFolderParser';
import { DealStatusIndicator } from './StatusText';

interface CasesListViewProps {
  cases: AuditCase[];
  hotFolderStatus: HotFolderStatusResponse | null;
  analyzingFolder: string | null;
  batchAnalyzing: boolean;
  hotFolderError: string | null;
  onRefreshHotFolder: () => void;
  onUploadFolder: (files: FileList) => Promise<void>;
  onAnalyzeFolder: (project: HotFolderProject) => Promise<void>;
  onAnalyzeAllPending: () => Promise<void>;
  onDeleteFolder: (folderName: string) => Promise<void>;
  onOpenNormsTab: () => void;
  onOpenCase: (caseId: string) => void;
  onCreateNew: () => void;
}

const STATUS_TABS: Array<{ id: DealStatus | 'todos'; label: string }> = [
  { id: 'todos', label: 'Todos' },
  { id: 'nao_conforme', label: 'Divergente' },
  { id: 'atencao', label: 'Com ressalvas' },
  { id: 'conforme', label: 'Liberado' },
];

export function CasesListView({
  cases,
  hotFolderStatus,
  analyzingFolder,
  batchAnalyzing,
  hotFolderError,
  onRefreshHotFolder,
  onUploadFolder,
  onAnalyzeFolder,
  onAnalyzeAllPending,
  onDeleteFolder,
  onOpenNormsTab,
  onOpenCase,
  onCreateNew,
}: CasesListViewProps) {
  const [statusFilter, setStatusFilter] = useState<DealStatus | 'todos'>('todos');
  const [query, setQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const filtered = filterCases(cases, { status: statusFilter, query });
  const detectedProjects = hotFolderStatus?.projects || [];
  const pendingCount = detectedProjects.filter(
    (p) => getHotFolderProjectSyncState(p, cases).status !== 'analisada'
  ).length;
  const normsCount = hotFolderStatus?.normsFiles.length || 0;

  const handleFolderPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      await onUploadFolder(files);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#0F172A]">
            Projetos & TDP
          </h1>
          <p className="mt-1.5 text-sm text-[#64748B]">
            Cada pasta adicionada em <span className="font-mono text-xs text-[#334155]">hotfolder/projetos/</span> vira automaticamente um projeto pronto para análise com as normas de consulta.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onOpenNormsTab}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD2DC] hover:bg-[#F8FAFC] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            Normas ({normsCount})
          </button>
        </div>
      </div>

      {/* Hot Folder Auto-Detected Projects Section */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E6EC] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <FolderInput className="w-4 h-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Pasta quente — projetos detectados ({detectedProjects.length})
              </h2>
              {pendingCount > 0 && (
                <span className="text-xs font-medium text-[#B45309] whitespace-nowrap">
                  {pendingCount} {pendingCount === 1 ? 'pendente de análise' : 'pendentes de análise'}
                </span>
              )}
            </div>
            <p className="text-xs text-[#64748B] mt-1 font-mono tabular-nums">
              {hotFolderStatus?.projectsPath || 'hotfolder/projetos'} · Consulta: {hotFolderStatus?.normsPath || 'hotfolder/consulta_normas'} ({normsCount} {normsCount === 1 ? 'arquivo' : 'arquivos'})
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <input
              ref={folderInputRef}
              type="file"
              multiple
              webkitdirectory=""
              onChange={handleFolderPick}
              className="hidden"
            />
            <button
              type="button"
              onClick={onRefreshHotFolder}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Atualizar
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              Adicionar pasta
            </button>
            {pendingCount > 0 && (
              <button
                type="button"
                disabled={batchAnalyzing || Boolean(analyzingFolder)}
                onClick={onAnalyzeAllPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {batchAnalyzing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Analisar pendentes ({pendingCount})
              </button>
            )}
          </div>
        </div>

        {hotFolderError && (
          <div className="px-5 py-3 bg-[#FEF2F2] border-b border-[#FECACA] flex items-start gap-2.5 text-xs text-[#991B1B]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">{hotFolderError}</p>
          </div>
        )}

        {detectedProjects.length === 0 ? (
          <div className="py-10 px-6 text-center text-xs text-[#64748B]">
            Nenhuma pasta encontrada em <span className="font-mono">hotfolder/projetos/</span>. Adicione uma pasta do computador ou crie uma estrutura pela aba Nova análise.
          </div>
        ) : (
          <div className="divide-y divide-[#E2E6EC]">
            {detectedProjects.map((project) => {
              const sync = getHotFolderProjectSyncState(project, cases);
              const isBusy = analyzingFolder === project.folderName;

              return (
                <div
                  key={project.folderName}
                  className="px-5 py-4 hover:bg-[#F8FAFC] transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="font-medium text-sm text-[#0F172A]">
                        {project.displayName}
                      </span>
                      <span className="font-mono text-xs text-[#64748B] tabular-nums">
                        {project.poCodeHint} · {project.tdpCodeHint}
                      </span>
                      {sync.status === 'analisada' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D]">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Analisada
                        </span>
                      ) : sync.status === 'atualizada' ? (
                        <span className="text-xs font-medium text-[#1D4ED8]">
                          Atualizada (novos arquivos)
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-[#B45309]">
                          Pendente de análise
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#475569]">
                      <span className="font-mono text-[#64748B] break-all">
                        /{project.folderName}
                      </span>
                      {project.categories.map((cat) => (
                        <span key={cat.name} className="whitespace-nowrap">
                          <span className="font-medium text-[#0F172A]">{cat.name}</span>{' '}
                          <span className="text-[#64748B]">
                            ({getRoleLabel(cat.role)} · {cat.files.length})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {sync.linkedCaseId && (
                      <button
                        type="button"
                        onClick={() => onOpenCase(sync.linkedCaseId!)}
                        className="px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#CBD2DC] rounded-md hover:bg-white whitespace-nowrap cursor-pointer"
                      >
                        Abrir revisão
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy || batchAnalyzing}
                      onClick={() => onAnalyzeFolder(project)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          Analisando…
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                          {sync.status === 'analisada' ? 'Reanalisar com IA' : 'Analisar com IA'}
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={`Remover pasta ${project.folderName}`}
                      onClick={() => onDeleteFolder(project.folderName)}
                      className="p-1.5 text-[#64748B] hover:text-[#B91C1C] rounded-md transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filtrar por situação"
          className="inline-flex items-center gap-1 p-1 bg-[#EAECEF] rounded-md overflow-x-auto max-w-full"
        >
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'bg-white text-[#0F172A]' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-80">
          <Search
            className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar P.O., TDP ou cliente"
            aria-label="Buscar projetos e TDPs"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
          />
        </div>
      </div>

      {/* Data Table */}
      <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <p className="text-sm font-medium text-[#0F172A]">
              Nenhum projeto encontrado para os filtros atuais
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setStatusFilter('todos');
              }}
              className="mt-4 px-3.5 py-2 text-xs font-medium text-[#1D4ED8] border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] cursor-pointer"
            >
              Limpar filtros
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[920px]">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left text-xs font-medium text-[#64748B]">
                  <th className="py-3 px-5">P.O. / Equipamento</th>
                  <th className="py-3 px-4">Cliente & Normas</th>
                  <th className="py-3 px-4">Situação</th>
                  <th className="py-3 px-4 text-right">Adicionais</th>
                  <th className="py-3 px-4 text-right">Docs falt.</th>
                  <th className="py-3 px-4 text-right">Obsoletos / Dup.</th>
                  <th className="py-3 px-4 text-right">Peso BOM</th>
                  <th className="py-3 px-5 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC]">
                {filtered.map((c) => {
                  const m = getCaseMetrics(c);
                  return (
                    <tr key={c.id} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="py-4 px-5">
                        <button
                          type="button"
                          onClick={() => onOpenCase(c.id)}
                          className="text-left font-medium text-[#0F172A] hover:text-[#1D4ED8] transition-colors cursor-pointer"
                        >
                          {c.title}
                        </button>
                        <p className="font-mono text-xs text-[#64748B] mt-0.5 tabular-nums">
                          {c.poCode} · {c.tdpCode} · Recebido {formatDateBR(c.receivedAt)}
                        </p>
                      </td>
                      <td className="py-4 px-4 text-[#334155]">
                        <p>{c.clientName} → {c.endClient}</p>
                        <p className="text-xs text-[#64748B] mt-0.5">
                          {c.norms.slice(0, 3).join(' · ')}
                        </p>
                      </td>
                      <td className="py-4 px-4">
                        <DealStatusIndicator status={m.status} />
                      </td>
                      <td className="py-4 px-4 text-right font-mono tabular-nums text-[#B91C1C]">
                        {m.scopeAdditionalsCount}
                      </td>
                      <td className="py-4 px-4 text-right font-mono tabular-nums text-[#B45309]">
                        {m.missingDocsCount}
                      </td>
                      <td className="py-4 px-4 text-right font-mono tabular-nums text-[#475569]">
                        {m.obsoleteInActiveCount + m.duplicateDocsCount}
                      </td>
                      <td className="py-4 px-4 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                        {formatNumberBR(m.totalBomWeightKg, 1)} kg
                      </td>
                      <td className="py-4 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenCase(c.id)}
                          className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap cursor-pointer"
                        >
                          Abrir revisão
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

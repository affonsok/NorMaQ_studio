import {
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileText,
  Mail,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AuditCase, ChangeCategory, OwnerRole } from '../types/audit';
import {
  buildCsvContent,
  formatDateBR,
  formatNumberBR,
  gerarEmailRevisaoTdp,
  gerarMensagemIndividual,
  getCaseMetrics,
  getDaysUntilDeadline,
} from '../utils/auditMetrics';
import {
  CategoryText,
  DealStatusIndicator,
  DocStatusText,
  RecordKindText,
  SeverityText,
  TdpStatusText,
} from './StatusText';

interface ComparatorViewProps {
  cases: AuditCase[];
  selectedCase: AuditCase;
  initialFindingId?: string;
  onSelectCase: (caseId: string) => void;
  onToggleFindingResolved: (caseId: string, findingId: string) => void;
  onUpdateFindingOwner: (caseId: string, findingId: string, owner: OwnerRole) => void;
  onUpdateFindingNote: (caseId: string, findingId: string, note: string) => void;
  onArchiveObsoleteDocs: (caseId: string) => void;
  onToggleTdpPosted: (caseId: string, tdpRowId: string) => void;
}

type ComparatorTab = 'revisoes' | 'documentos' | 'planilha_tdp' | 'email';

const OWNERS: OwnerRole[] = [
  'Custos / Contratos',
  'Gestor de Projeto',
  'Qualidade',
  'Soldagem',
  'Pintura',
  'Fabricação',
  'Doc Control',
  'Cliente',
];

const CATEGORY_FILTERS: Array<{ id: 'todos' | ChangeCategory; label: string }> = [
  { id: 'todos', label: 'Todos' },
  { id: 'material', label: 'Material' },
  { id: 'norma', label: 'Norma' },
  { id: 'dimensao', label: 'Dimensão' },
  { id: 'peso', label: 'Peso' },
  { id: 'cor_pintura', label: 'Cor / Pintura' },
  { id: 'ensaio', label: 'Ensaios' },
  { id: 'documento', label: 'Documentação' },
];

function triggerCsvDownload(filename: string, content: string) {
  const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function ComparatorView({
  cases,
  selectedCase,
  initialFindingId,
  onSelectCase,
  onToggleFindingResolved,
  onUpdateFindingOwner,
  onUpdateFindingNote,
  onArchiveObsoleteDocs,
  onToggleTdpPosted,
}: ComparatorViewProps) {
  const [activeTab, setActiveTab] = useState<ComparatorTab>('revisoes');
  const [catFilter, setCatFilter] = useState<'todos' | ChangeCategory>('todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFindingId, setSelectedFindingId] = useState<string>(
    initialFindingId || selectedCase.findings[0]?.id || ''
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (initialFindingId && selectedCase.findings.some((f) => f.id === initialFindingId)) {
      setSelectedFindingId(initialFindingId);
      setActiveTab('revisoes');
      return;
    }
    if (!selectedCase.findings.some((f) => f.id === selectedFindingId)) {
      setSelectedFindingId(selectedCase.findings[0]?.id || '');
    }
  }, [selectedCase.id, initialFindingId]);

  const metrics = getCaseMetrics(selectedCase);
  const daysLeft = getDaysUntilDeadline(selectedCase.reviewDeadline);

  const filteredFindings = selectedCase.findings.filter((f) => {
    if (catFilter !== 'todos' && f.category !== catFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const hay = `${f.recordCode} ${f.pnRef} ${f.title} ${f.beforeText} ${f.afterText} ${f.owner}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const activeFinding =
    selectedCase.findings.find((f) => f.id === selectedFindingId) ||
    filteredFindings[0] ||
    null;

  const activeDocs = selectedCase.documents.filter(
    (d) => d.bucket === 'vigente' && d.status !== 'obsoleto'
  );
  const missingDocs = selectedCase.documents.filter((d) => d.bucket === 'faltante');
  const refAndObsoleteDocs = selectedCase.documents.filter(
    (d) => d.bucket === 'obsoleto' || d.bucket === 'referencia'
  );
  const archivableCount = selectedCase.documents.filter(
    (d) => d.bucket === 'vigente' && (d.status === 'duplicado' || d.status === 'fora_escopo')
  ).length;

  const emailDraft = gerarEmailRevisaoTdp(selectedCase);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback ignored cleanly.
    }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
  };

  const handleExportTdpCsv = () => {
    const headers = [
      'P.O.',
      'TDP',
      'PN',
      'Equipamento',
      'Rev. Anterior',
      'Rev. Atual',
      'Recebido em',
      'Prazo 3 dias',
      'Peso Anterior (kg)',
      'Peso Atual (kg)',
      'Status',
      'Adicional Escopo',
      'Postado no Sistema',
      'Resumo das Mudanças',
    ];
    const rows = selectedCase.tdpRows.map((r) => [
      selectedCase.poCode,
      selectedCase.tdpCode,
      r.pn,
      r.equipmentName,
      r.previousRev,
      r.currentRev,
      formatDateBR(r.receivedAt),
      formatDateBR(r.deadlineAt),
      r.weightPrevKg,
      r.weightCurrKg,
      r.status,
      r.scopeAdditional ? 'Sim' : 'Não',
      r.postedInSystem ? 'Sim' : 'Não',
      r.changesSummary,
    ]);
    triggerCsvDownload(`${selectedCase.tdpCode}_controle.csv`, buildCsvContent(headers, rows));
  };

  return (
    <div className="space-y-6">
      {/* Header & Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B]">
            <span className="font-mono font-medium text-[#0F172A] tabular-nums">
              {selectedCase.poCode}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{selectedCase.tdpCode}</span>
            <span aria-hidden="true">·</span>
            <span>{selectedCase.clientName}</span>
            <span aria-hidden="true">·</span>
            <DealStatusIndicator status={metrics.status} />
          </div>
          <h1 className="mt-1.5 text-xl sm:text-2xl font-semibold tracking-tight text-[#0F172A]">
            {selectedCase.title}
          </h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Normas: {selectedCase.norms.join(' · ')}
          </p>
        </div>

        <div className="w-full lg:w-80 shrink-0">
          <label htmlFor="select-case" className="block text-xs font-medium text-[#64748B] mb-1">
            Trocar P.O. / TDP
          </label>
          <select
            id="select-case"
            value={selectedCase.id}
            onChange={(e) => onSelectCase(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
          >
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.poCode} — {c.tdpCode}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Verdict & 3-Day Window Strip */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E6EC] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <p className="text-sm text-[#334155] leading-relaxed max-w-4xl">
            <strong className="font-semibold text-[#0F172A]">
              {selectedCase.previousRevLabel} → {selectedCase.currentRevLabel}:{' '}
            </strong>
            {selectedCase.summary}
          </p>
          <div className="shrink-0 text-left lg:text-right">
            <p className="text-xs text-[#64748B]">Prazo para contestar (3 dias)</p>
            <p
              className={`mt-0.5 inline-flex items-center gap-1.5 font-mono text-sm font-semibold tabular-nums ${
                metrics.openActionItems === 0
                  ? 'text-[#15803D]'
                  : daysLeft <= 1
                    ? 'text-[#B91C1C]'
                    : 'text-[#B45309]'
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
              {formatDateBR(selectedCase.reviewDeadline)}
              {metrics.openActionItems > 0 &&
                ` (${daysLeft <= 0 ? 'hoje' : `${daysLeft}d`})`}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-[#E2E6EC] bg-[#F8FAFC]">
          <div className="px-5 py-3">
            <p className="text-xs text-[#64748B]">Adicionais de escopo</p>
            <p className="font-mono text-lg font-semibold text-[#B91C1C] tabular-nums mt-0.5">
              {metrics.scopeAdditionalsCount}
            </p>
          </div>
          <div className="px-5 py-3">
            <p className="text-xs text-[#64748B]">Alterações pendentes</p>
            <p className="font-mono text-lg font-semibold text-[#B45309] tabular-nums mt-0.5">
              {metrics.openActionItems}
            </p>
          </div>
          <div className="px-5 py-3">
            <p className="text-xs text-[#64748B]">Docs faltantes / duplicados</p>
            <p className="font-mono text-lg font-semibold text-[#0F172A] tabular-nums mt-0.5">
              {metrics.missingDocsCount} / {metrics.duplicateDocsCount}
            </p>
          </div>
          <div className="px-5 py-3">
            <p className="text-xs text-[#64748B]">Peso BOM mapeado</p>
            <p className="font-mono text-lg font-semibold text-[#0F172A] tabular-nums mt-0.5">
              {formatNumberBR(metrics.totalBomWeightKg, 1)} kg
            </p>
          </div>
        </div>
      </section>

      {/* Sub-navigation Tabs */}
      <div className="border-b border-[#E2E6EC] flex items-center gap-6 overflow-x-auto">
        {(
          [
            { id: 'revisoes', label: `Comparação de revisões (${selectedCase.findings.length})` },
            { id: 'documentos', label: `Documentos & pastas (${selectedCase.documents.length})` },
            { id: 'planilha_tdp', label: `Planilha TDP (${selectedCase.tdpRows.length})` },
            { id: 'email', label: 'E-mail de notificação' },
          ] as Array<{ id: ComparatorTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'border-[#1D4ED8] text-[#1D4ED8]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Side-by-side Revision Diff */}
      {activeTab === 'revisoes' && (
        <div className="space-y-4">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-[#EAECEF] rounded-md overflow-x-auto max-w-full">
              {CATEGORY_FILTERS.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCatFilter(cat.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    catFilter === cat.id
                      ? 'bg-white text-[#0F172A]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="relative w-full xl:w-72">
              <Search
                className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar PN, TQ, material ou texto"
                aria-label="Buscar alterações na revisão"
                className="w-full pl-9 pr-3 py-1.5 text-sm bg-white border border-[#CBD2DC] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[1.55fr_1fr] gap-6 items-start">
            <div className="space-y-3">
              {filteredFindings.length === 0 ? (
                <div className="bg-white border border-[#E2E6EC] rounded-lg p-10 text-center">
                  <p className="text-sm font-medium text-[#0F172A]">
                    Nenhuma alteração encontrada nesta categoria
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setCatFilter('todos');
                      setSearchQuery('');
                    }}
                    className="mt-3 text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    Mostrar todas as alterações
                  </button>
                </div>
              ) : (
                filteredFindings.map((finding) => {
                  const isSelected = activeFinding?.id === finding.id;
                  const rightBg =
                    finding.resolved || finding.type === 'conforme'
                      ? 'bg-[#F0FDF4]'
                      : finding.type === 'divergente'
                        ? 'bg-[#FFFBEB]'
                        : finding.type === 'novo'
                          ? 'bg-[#F0F9FF]'
                          : 'bg-[#FEF2F2]';

                  return (
                    <article
                      key={finding.id}
                      className={`bg-white border rounded-lg overflow-hidden transition-colors ${
                        isSelected ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]/20' : 'border-[#E2E6EC]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedFindingId(finding.id)}
                        className="w-full text-left px-5 py-3.5 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <RecordKindText kind={finding.recordKind} code={finding.recordCode} />
                            <span className="text-[#CBD2DC]" aria-hidden="true">·</span>
                            <CategoryText category={finding.category} />
                            <span className="text-[#CBD2DC]" aria-hidden="true">·</span>
                            <SeverityText severity={finding.severity} />
                            <span className="text-[#CBD2DC]" aria-hidden="true">·</span>
                            <span className="font-mono text-xs text-[#64748B]">{finding.pnRef}</span>
                          </div>
                          <h3 className="mt-1 text-sm font-semibold text-[#0F172A]">
                            {finding.title}
                          </h3>
                        </div>
                        <div className="text-left sm:text-right shrink-0">
                          {finding.resolved ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D] whitespace-nowrap">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Resolvido
                            </span>
                          ) : (
                            <span className="text-xs text-[#64748B] whitespace-nowrap">
                              Setor: <strong className="font-medium text-[#0F172A]">{finding.owner}</strong>
                            </span>
                          )}
                        </div>
                      </button>

                      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#E2E6EC]">
                        <div className="p-4 bg-[#FAFBFD]">
                          <p className="text-[11px] font-medium text-[#64748B] mb-1.5">
                            {selectedCase.previousRevLabel} (anterior)
                          </p>
                          <p className="text-xs leading-relaxed text-[#334155]">
                            {finding.beforeText}
                          </p>
                        </div>
                        <div className={`p-4 ${rightBg}`}>
                          <p className="text-[11px] font-medium text-[#475569] mb-1.5">
                            {selectedCase.currentRevLabel} (atual)
                          </p>
                          <p className="text-xs leading-relaxed text-[#0F172A] font-medium">
                            {finding.afterText}
                          </p>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>

            {/* Detail & Action Panel */}
            <aside className="bg-white border border-[#E2E6EC] rounded-lg xl:sticky xl:top-20">
              {activeFinding ? (
                <div className="divide-y divide-[#E2E6EC]">
                  <div className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <RecordKindText kind={activeFinding.recordKind} code={activeFinding.recordCode} />
                      <SeverityText severity={activeFinding.severity} />
                    </div>
                    <h2 className="mt-1.5 text-base font-semibold text-[#0F172A]">
                      {activeFinding.title}
                    </h2>
                    <p className="mt-0.5 text-xs font-mono text-[#64748B]">
                      {activeFinding.pnRef} · {activeFinding.clauseRef}
                    </p>
                    <p className="mt-2.5 text-sm text-[#334155] leading-relaxed">
                      {activeFinding.description}
                    </p>
                  </div>

                  {(activeFinding.scopeImpact ||
                    activeFinding.costImpactEstimate ||
                    activeFinding.leadTimeImpact) && (
                    <div className="p-4 bg-[#FEF2F2]/60 space-y-1.5 text-xs">
                      <p className="font-semibold text-[#991B1B]">
                        Impacto de escopo, custo e prazo
                      </p>
                      {activeFinding.costImpactEstimate && (
                        <p className="text-[#334155]">
                          Custo estimado:{' '}
                          <strong className="font-mono text-[#0F172A]">
                            {activeFinding.costImpactEstimate}
                          </strong>
                        </p>
                      )}
                      {activeFinding.leadTimeImpact && (
                        <p className="text-[#334155]">
                          Prazo de suprimento:{' '}
                          <strong className="font-mono text-[#0F172A]">
                            {activeFinding.leadTimeImpact}
                          </strong>
                        </p>
                      )}
                    </div>
                  )}

                  <div className="p-4 space-y-3">
                    <div>
                      <p className="text-xs font-medium text-[#64748B]">Regra / norma aplicável</p>
                      <p className="mt-1 text-sm text-[#0F172A] leading-relaxed">
                        {activeFinding.specRule}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="finding-owner"
                          className="block text-xs font-medium text-[#64748B] mb-1"
                        >
                          Setor responsável
                        </label>
                        <select
                          id="finding-owner"
                          value={activeFinding.owner}
                          onChange={(e) =>
                            onUpdateFindingOwner(
                              selectedCase.id,
                              activeFinding.id,
                              e.target.value as OwnerRole
                            )
                          }
                          className="w-full px-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
                        >
                          {OWNERS.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-[#64748B] mb-1">Prazo</p>
                        <p className="px-3 py-2 text-xs font-mono tabular-nums text-[#0F172A] bg-[#F8FAFC] border border-[#E2E6EC] rounded-md">
                          {formatDateBR(activeFinding.dueDate)}
                        </p>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="finding-note"
                        className="block text-xs font-medium text-[#64748B] mb-1"
                      >
                        Registro de tratativa / resposta do cliente
                      </label>
                      <textarea
                        id="finding-note"
                        rows={2}
                        value={activeFinding.auditNote}
                        onChange={(e) =>
                          onUpdateFindingNote(selectedCase.id, activeFinding.id, e.target.value)
                        }
                        placeholder="Ex.: TQ enviada no e-Click; aguardando resposta da Baker Hughes..."
                        className="w-full px-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none resize-none"
                      />
                    </div>
                  </div>

                  <div className="p-4 flex flex-col gap-2 bg-[#F8FAFC]">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          activeFinding.id,
                          gerarMensagemIndividual(selectedCase, activeFinding)
                        )
                      }
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD2DC] rounded-md hover:bg-[#F1F3F6] cursor-pointer"
                    >
                      {copiedKey === activeFinding.id ? (
                        <>
                          <Check className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
                          Aviso copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" aria-hidden="true" />
                          Copiar aviso {activeFinding.recordCode}
                        </>
                      )}
                    </button>

                    {activeFinding.type !== 'conforme' && (
                      <button
                        type="button"
                        onClick={() =>
                          onToggleFindingResolved(selectedCase.id, activeFinding.id)
                        }
                        className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-md cursor-pointer ${
                          activeFinding.resolved
                            ? 'bg-white text-[#334155] border border-[#CBD2DC] hover:bg-[#F1F3F6]'
                            : 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]'
                        }`}
                      >
                        {activeFinding.resolved ? (
                          <>
                            <RotateCcw className="w-4 h-4" aria-hidden="true" />
                            Reabrir item
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                            Marcar como resolvido
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center text-sm text-[#64748B]">
                  Selecione uma alteração à esquerda para registrar a tratativa.
                </div>
              )}
            </aside>
          </div>
        </div>
      )}

      {/* TAB 2: Documents & Folder Hygiene (Active / Missing / Obsolete / Reference) */}
      {activeTab === 'documentos' && (
        <div className="space-y-5">
          {archivableCount > 0 && (
            <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-[#92400E] leading-relaxed">
                Foram detectados <strong>{archivableCount}</strong> arquivo(s) duplicado(s) ou fora de escopo misturados na pasta vigente. Separe-os para evitar compras ou fabricação com documento errado.
              </p>
              <button
                type="button"
                onClick={() => onArchiveObsoleteDocs(selectedCase.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                Mover para Obsoletos / Referência
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E2E6EC] bg-[#F8FAFC]">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Pasta vigente ({activeDocs.length}) e faltantes ({missingDocs.length})
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Documentos ativos da {selectedCase.currentRevLabel}
                </p>
              </div>
              <ul className="divide-y divide-[#E2E6EC]">
                {[...activeDocs, ...missingDocs].map((doc) => (
                  <li
                    key={doc.id}
                    className={`p-4 ${doc.status === 'faltante' ? 'bg-[#FEF2F2]/60' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <FileText className="w-4 h-4 text-[#64748B] mt-0.5 shrink-0" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#0F172A] break-all">{doc.name}</p>
                          <p className="text-xs text-[#64748B] mt-0.5 font-mono tabular-nums">
                            {doc.pnRef} · {doc.revision} · {doc.category}
                            {doc.receivedAt ? ` · ${formatDateBR(doc.receivedAt)}` : ''}
                          </p>
                        </div>
                      </div>
                      <DocStatusText status={doc.status} />
                    </div>
                    <p className="mt-2 text-xs text-[#334155] leading-relaxed pl-6">
                      {doc.excerpt}
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E2E6EC] bg-[#F8FAFC]">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Pasta Obsoletos & Referência ({refAndObsoleteDocs.length})
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Revisões antigas preservadas para histórico e arquivos fora do escopo
                </p>
              </div>
              {refAndObsoleteDocs.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#64748B]">
                  Nenhum documento arquivado ainda nesta P.O.
                </div>
              ) : (
                <ul className="divide-y divide-[#E2E6EC]">
                  {refAndObsoleteDocs.map((doc) => (
                    <li key={doc.id} className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <Archive className="w-4 h-4 text-[#64748B] mt-0.5 shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#475569] break-all">{doc.name}</p>
                            <p className="text-xs text-[#64748B] mt-0.5 font-mono tabular-nums">
                              {doc.pnRef} · {doc.revision} · {doc.bucket === 'obsoleto' ? 'Pasta: /Obsoletos' : 'Pasta: /Referência'}
                            </p>
                          </div>
                        </div>
                        <DocStatusText status={doc.status} />
                      </div>
                      <p className="mt-2 text-xs text-[#64748B] leading-relaxed pl-6">
                        {doc.excerpt}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TAB 3: Planilha de Controle TDP */}
      {activeTab === 'planilha_tdp' && (
        <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Planilha de controle TDP — {selectedCase.tdpCode}
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Entrega obrigatória nº 2: PNs, revisões, prazo de 3 dias, delta de peso e liberação no e-Click
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportTdpCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Exportar TDP (CSV)
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[920px]">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left text-xs font-medium text-[#64748B]">
                  <th className="py-3 px-5">PN</th>
                  <th className="py-3 px-4">Equipamento</th>
                  <th className="py-3 px-4">Revisão</th>
                  <th className="py-3 px-4">Recebido / Prazo</th>
                  <th className="py-3 px-4 text-right">Peso (kg)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Mudanças</th>
                  <th className="py-3 px-5 text-right">e-Click</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC]">
                {selectedCase.tdpRows.map((row) => {
                  const delta = row.weightCurrKg - row.weightPrevKg;
                  return (
                    <tr key={row.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3.5 px-5 font-mono text-xs font-semibold text-[#0F172A] whitespace-nowrap">
                        {row.pn}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#0F172A]">{row.equipmentName}</td>
                      <td className="py-3.5 px-4 font-mono text-xs text-[#334155] whitespace-nowrap">
                        {row.previousRev} → <strong>{row.currentRev}</strong>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-[#64748B] whitespace-nowrap">
                        {formatDateBR(row.receivedAt)} · lim. {formatDateBR(row.deadlineAt)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className="text-[#0F172A]">{formatNumberBR(row.weightCurrKg)}</span>
                        {delta !== 0 && (
                          <span className={`ml-1.5 ${delta > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}>
                            ({delta > 0 ? '+' : ''}{formatNumberBR(delta)})
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <TdpStatusText status={row.status} />
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#334155] max-w-xs">
                        {row.changesSummary}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => onToggleTdpPosted(selectedCase.id, row.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap cursor-pointer ${
                            row.postedInSystem
                              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                              : 'bg-white border-[#CBD2DC] text-[#334155] hover:bg-[#F1F3F6]'
                          }`}
                        >
                          {row.postedInSystem ? 'Postado' : 'Marcar postado'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: Notification Email Draft */}
      {activeTab === 'email' && (
        <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Mail className="w-4 h-4 text-[#1D4ED8] mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Rascunho de e-mail de notificação por revisão
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Entrega obrigatória nº 3: pronto para copiar e enviar para Gestor, Qualidade, Soldagem, Pintura e Doc Control
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('email-tdp', emailDraft)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedKey === 'email-tdp' ? (
                <>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  E-mail copiado
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Copiar e-mail completo
                </>
              )}
            </button>
          </div>
          <div className="p-5 bg-[#FAFBFD]">
            <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-[#0F172A]">
              {emailDraft}
            </pre>
          </div>
        </section>
      )}
    </div>
  );
}

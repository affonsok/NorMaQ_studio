import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  FileText,
  GitCompare,
  Lock,
  Plus,
  Table2,
  Grid3x3,
  Upload,
} from 'lucide-react';
import type {
  BaselineDiffRow,
  BomEquipment,
  ComplianceStatus,
  MocRecord,
  ProjectBaseline,
  RequirementEvidence,
  RequirementItem,
} from '../../types/platform';
import { platformApi } from '../../utils/platformApi';

interface RequirementsViewProps {
  projectId: string;
  onBaselineChanged: () => void;
  onJumpToCitation: (docCode: string) => void;
}

type ViewMode = 'grade' | 'documento' | 'matriz';
type InspectorTab = 'rastreabilidade' | 'parecer' | 'evidencias' | 'moc' | 'historico';

const STATUS_STYLE: Record<ComplianceStatus, string> = {
  CONFORME: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PARCIALMENTE_CONFORME: 'bg-amber-50 text-amber-800 border-amber-200',
  NAO_CONFORME: 'bg-red-50 text-danger border-red-200',
  CONFLITO_NORMATIVO: 'bg-rose-100 text-rose-900 border-rose-300',
  AUSENTE: 'bg-blue-50 text-added border-blue-200',
};

const STATUS_LABEL: Record<ComplianceStatus, string> = {
  CONFORME: 'Conforme',
  PARCIALMENTE_CONFORME: 'Parcial',
  NAO_CONFORME: 'Não conforme',
  CONFLITO_NORMATIVO: 'Conflito',
  AUSENTE: 'Ausente',
};

export function RequirementsView({ projectId, onBaselineChanged, onJumpToCitation }: RequirementsViewProps) {
  const [bom, setBom] = useState<BomEquipment[]>([]);
  const [selectedEqId, setSelectedEqId] = useState<string | null>(null);
  const [reqs, setReqs] = useState<RequirementItem[]>([]);
  const [mocs, setMocs] = useState<MocRecord[]>([]);
  const [baselines, setBaselines] = useState<ProjectBaseline[]>([]);

  const [viewMode, setViewMode] = useState<ViewMode>('grade');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('rastreabilidade');
  const [selectedReqId, setSelectedReqId] = useState<string | null>(null);
  const [evidences, setEvidences] = useState<RequirementEvidence[]>([]);
  const [globalFilter, setGlobalFilter] = useState('');
  const [sortField, setSortField] = useState<'code' | 'title' | 'status' | 'qualityScore' | 'verificationMethod'>('code');
  const [sortAsc, setSortAsc] = useState(true);

  // Inline create / evidence / baseline modals
  const [newReqOpen, setNewReqOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newText, setNewText] = useState('');
  const [newDocCode, setNewDocCode] = useState('API-6A-21ED');

  const [evTitle, setEvTitle] = useState('');
  const [evType, setEvType] = useState('FAT');

  const [blModalOpen, setBlModalOpen] = useState(false);
  const [blName, setBlName] = useState('');
  const [blDesc, setBlDesc] = useState('');
  const [cmpLeft, setCmpLeft] = useState('');
  const [cmpRight, setCmpRight] = useState('');
  const [cmpDiffs, setCmpDiffs] = useState<BaselineDiffRow[] | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((c) => (c === msg ? null : c)), 4000);
  };

  const loadData = async () => {
    const [b, r, m, bl] = await Promise.all([
      platformApi.getBom(projectId),
      platformApi.listRequirements(projectId),
      platformApi.listMocs(projectId),
      platformApi.listBaselines(projectId),
    ]);
    setBom(b);
    setReqs(r);
    setMocs(m);
    setBaselines(bl);
    if (bl.length >= 2 && !cmpLeft && !cmpRight) {
      setCmpLeft(bl[bl.length - 1].id);
      setCmpRight(bl[0].id);
    }
    if (r.length > 0 && (!selectedReqId || !r.some((x) => x.id === selectedReqId))) {
      setSelectedReqId(r[0].id);
    }
  };

  useEffect(() => {
    loadData().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    if (!selectedReqId) {
      setEvidences([]);
      return;
    }
    platformApi.listEvidence(selectedReqId).then(setEvidences).catch(() => setEvidences([]));
  }, [selectedReqId]);

  const filteredReqs = useMemo(() => {
    if (!selectedEqId) return reqs;
    return reqs.filter((r) => r.equipmentId === selectedEqId);
  }, [reqs, selectedEqId]);

  const selectedReq = useMemo(() => reqs.find((r) => r.id === selectedReqId) || null, [reqs, selectedReqId]);

  const handleStatusChange = async (reqItem: RequirementItem, status: ComplianceStatus) => {
    try {
      await platformApi.updateRequirement(reqItem.id, { status });
      await loadData();
      notify(`${reqItem.code} atualizado para ${STATUS_LABEL[status]}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sem permissão para editar.');
    }
  };

  const handleClearSuspect = async (reqItem: RequirementItem) => {
    try {
      await platformApi.updateRequirement(reqItem.id, { suspectLink: false });
      await loadData();
      notify(`Suspect Link de ${reqItem.code} validado e limpo.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao limpar alerta.');
    }
  };

  const handleCreateReq = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await platformApi.createRequirement(projectId, {
        title: newTitle,
        text: newText,
        equipmentId: selectedEqId || bom[1]?.id || bom[0]?.id,
        sourceDocCode: newDocCode,
      });
      setNewTitle('');
      setNewText('');
      setNewReqOpen(false);
      await loadData();
      notify(`${res.code} criado com Score QV ${res.qualityScore}/5.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao criar requisito.');
    }
  };

  const handleAddEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReq) return;
    try {
      await platformApi.addEvidence(selectedReq.id, { type: evType, title: evTitle });
      setEvTitle('');
      const ev = await platformApi.listEvidence(selectedReq.id);
      setEvidences(ev);
      await loadData();
      notify('Evidência anexada ao requisito.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao anexar evidência.');
    }
  };

  const handleFreezeBaseline = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await platformApi.freezeBaseline(projectId, blName, blDesc);
      setBlName('');
      setBlDesc('');
      await loadData();
      onBaselineChanged();
      notify(`Baseline "${res.name}" congelada com ${res.requirementCount} requisitos.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sem permissão para congelar Baseline.');
    }
  };

  const handleCompareBaselines = async () => {
    if (!cmpLeft || !cmpRight) return;
    const res = await platformApi.compareBaselines(cmpLeft, cmpRight);
    setCmpDiffs(res.diffs);
  };

  const displayedReqs = useMemo(() => {
    const q = globalFilter.trim().toLowerCase();
    const list = q
      ? filteredReqs.filter(
          (r) =>
            r.code.toLowerCase().includes(q) ||
            r.title.toLowerCase().includes(q) ||
            r.text.toLowerCase().includes(q) ||
            (r.sourceDocCode || '').toLowerCase().includes(q)
        )
      : filteredReqs;

    return [...list].sort((a, b) => {
      const av = a[sortField];
      const bv = b[sortField];
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av || '').localeCompare(String(bv || ''), 'pt-BR');
      return sortAsc ? cmp : -cmp;
    });
  }, [filteredReqs, globalFilter, sortField, sortAsc]);

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) setSortAsc((v) => !v);
    else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const relatedMocs = selectedReq ? mocs.filter((m) => m.requirementId === selectedReq.id) : [];

  // Unique norms for Traceability Matrix
  const uniqueNorms = useMemo(() => {
    const s = new Set<string>();
    filteredReqs.forEach((r) => {
      if (r.sourceDocCode) s.add(r.sourceDocCode);
    });
    return [...s].sort();
  }, [filteredReqs]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-line pb-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">Requisitos, Matriz Viva & Baselines</h1>
          <p className="text-xs text-ink-muted">
            Hierarquia de equipamentos (BOM), edição inline na Grade Técnica, Matriz de Rastreabilidade e congelamento de Baselines.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap shrink-0 items-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-md border border-line bg-surface-muted p-0.5">
            {(
              [
                { id: 'grade', label: 'Grade', icon: Table2 },
                { id: 'documento', label: 'Documento', icon: FileText },
                { id: 'matriz', label: 'Matriz', icon: Grid3x3 },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewMode(m.id)}
                  data-testid={`req-mode-${m.id}`}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                    viewMode === m.id ? 'bg-surface text-ink border border-line shadow-xs' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {m.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setBlModalOpen(true)}
            data-testid="open-baselines-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink hover:bg-canvas"
          >
            <Lock className="h-3.5 w-3.5 text-accent" />
            Baselines ({baselines.length})
          </button>

          <button
            type="button"
            onClick={() => setNewReqOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-2.5 text-xs font-medium text-white hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            Requisito
          </button>
        </div>
      </div>

      {toast && (
        <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">{toast}</div>
      )}

      {newReqOpen && (
        <form onSubmit={handleCreateReq} className="rounded-lg border border-line bg-surface p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <input
            type="text"
            required
            placeholder="Título do requisito"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            className="md:col-span-4 h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Texto normativo (deve conter verbo imperativo e critério mensurável)"
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            className="md:col-span-5 h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs"
          />
          <input
            type="text"
            placeholder="Norma origem"
            value={newDocCode}
            onChange={(e) => setNewDocCode(e.target.value)}
            className="md:col-span-2 h-9 rounded border border-line-strong bg-canvas px-2 text-xs font-mono"
          />
          <button type="submit" className="md:col-span-1 h-9 rounded bg-accent text-xs font-medium text-white">
            Salvar
          </button>
        </form>
      )}

      {/* 3-Pane Jama / DOORS Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
        {/* Left Pane: BOM Tree */}
        <aside className="xl:col-span-2 rounded-lg border border-line bg-surface overflow-hidden">
          <div className="border-b border-line px-3 py-2.5 text-xs font-semibold text-ink">
            Árvore BOM (Equipamentos)
          </div>
          <div className="p-2 space-y-0.5">
            <button
              type="button"
              onClick={() => setSelectedEqId(null)}
              className={`flex w-full items-center justify-between rounded px-2.5 py-2 text-xs ${
                selectedEqId === null ? 'bg-blue-50 text-accent font-semibold' : 'text-ink-secondary hover:bg-canvas'
              }`}
            >
              <span>Todos os equipamentos</span>
              <span className="font-mono text-[10px] tabular-nums">{reqs.length}</span>
            </button>
            {bom.map((eq) => {
              const count = reqs.filter((r) => r.equipmentId === eq.id).length;
              return (
                <button
                  key={eq.id}
                  type="button"
                  onClick={() => setSelectedEqId(eq.id)}
                  className={`flex w-full items-start justify-between rounded px-2.5 py-2 text-left text-xs ${
                    eq.parentId ? 'pl-5' : ''
                  } ${selectedEqId === eq.id ? 'bg-blue-50 text-accent font-semibold' : 'text-ink-secondary hover:bg-canvas'}`}
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[10px] font-semibold truncate">{eq.code}</div>
                    <div className="text-[11px] truncate">{eq.name}</div>
                  </div>
                  <span className="ml-2 shrink-0 font-mono text-[10px] tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Center Pane: Grade / Documento / Matriz */}
        <section className="xl:col-span-7 rounded-lg border border-line bg-surface overflow-hidden flex flex-col">
          <div className="border-b border-line px-3 py-2 flex items-center justify-between gap-2">
            <input
              type="text"
              placeholder="Filtrar requisitos na grade…"
              value={globalFilter}
              onChange={(e) => setGlobalFilter(e.target.value)}
              className="h-8 flex-1 rounded border border-line bg-canvas px-2.5 text-xs"
            />
            <span className="font-mono text-[10px] text-ink-muted shrink-0 tabular-nums">
              {filteredReqs.length} itens
            </span>
          </div>

          {viewMode === 'grade' && (
            <div className="overflow-x-auto max-h-[540px] overflow-y-auto diff-scroll">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-surface-muted text-[10px] font-mono uppercase text-ink-muted border-b border-line">
                  <tr>
                    {(
                      [
                        { field: 'code', label: 'Código' },
                        { field: 'title', label: 'Requisito' },
                        { field: 'status', label: 'Status' },
                        { field: 'qualityScore', label: 'QV' },
                        { field: 'verificationMethod', label: 'Verif.' },
                      ] as const
                    ).map((col) => (
                      <th
                        key={col.field}
                        onClick={() => toggleSort(col.field)}
                        className="px-2.5 py-2 cursor-pointer select-none whitespace-nowrap hover:text-ink"
                      >
                        <span className="inline-flex items-center gap-1">
                          {col.label}
                          <ArrowUpDown className="h-2.5 w-2.5 opacity-60" />
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {displayedReqs.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedReqId(item.id)}
                      className={`cursor-pointer transition-colors ${
                        selectedReqId === item.id ? 'bg-blue-50/70' : 'hover:bg-canvas'
                      }`}
                    >
                      <td className="px-2.5 py-2 align-top">
                        <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-ink whitespace-nowrap">
                          {item.suspectLink && (
                            <span title={item.suspectReason || 'Suspect Link'}>
                              <AlertTriangle className="h-3.5 w-3.5 text-danger" />
                            </span>
                          )}
                          {item.code}
                        </div>
                      </td>
                      <td className="px-2.5 py-2 align-top">
                        <div className="min-w-[180px] max-w-[260px]">
                          <div className="text-xs font-medium text-ink truncate">{item.title}</div>
                          <div className="text-[10px] font-mono text-ink-muted truncate">
                            {item.sourceDocCode || '—'} {item.sourceDocVersion || ''}
                            {item.sourceClauseNumber ? ` §${item.sourceClauseNumber}` : ''}
                          </div>
                        </div>
                      </td>
                      <td className="px-2.5 py-2 align-top">
                        <select
                          aria-label={`Status de ${item.code}`}
                          value={item.status}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => handleStatusChange(item, e.target.value as ComplianceStatus)}
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${STATUS_STYLE[item.status]}`}
                        >
                          {(Object.keys(STATUS_LABEL) as ComplianceStatus[]).map((st) => (
                            <option key={st} value={st}>
                              {STATUS_LABEL[st]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2.5 py-2 align-top">
                        <span
                          className={`font-mono text-[11px] font-semibold tabular-nums ${
                            item.qualityScore >= 4
                              ? 'text-ok'
                              : item.qualityScore >= 3
                              ? 'text-warn'
                              : 'text-danger'
                          }`}
                        >
                          {item.qualityScore.toFixed(1)}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 align-top">
                        <span className="font-mono text-[10px] text-ink-secondary">{item.verificationMethod}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {viewMode === 'documento' && (
            <div className="divide-y divide-line max-h-[540px] overflow-y-auto diff-scroll">
              {filteredReqs.map((r) => (
                <div
                  key={r.id}
                  onClick={() => setSelectedReqId(r.id)}
                  className={`p-3.5 cursor-pointer ${selectedReqId === r.id ? 'bg-blue-50/60' : 'hover:bg-canvas'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-ink">{r.code} — {r.title}</span>
                    <span className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold ${STATUS_STYLE[r.status]}`}>
                      {STATUS_LABEL[r.status]}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">{r.text}</p>
                </div>
              ))}
            </div>
          )}

          {viewMode === 'matriz' && (
            <div className="overflow-x-auto max-h-[540px] overflow-y-auto diff-scroll p-2">
              <table className="w-full text-[10px] border-collapse font-mono">
                <thead>
                  <tr>
                    <th className="border border-line bg-surface-muted px-2 py-1.5 text-left">REQ</th>
                    {uniqueNorms.map((n) => (
                      <th key={n} className="border border-line bg-surface-muted px-1.5 py-1.5 text-center whitespace-nowrap">
                        {n}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredReqs.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedReqId(r.id)}
                      className={`cursor-pointer ${selectedReqId === r.id ? 'bg-blue-50' : 'hover:bg-canvas'}`}
                    >
                      <td className="border border-line px-2 py-1.5 font-semibold whitespace-nowrap">{r.code}</td>
                      {uniqueNorms.map((n) => {
                        const match = r.sourceDocCode === n;
                        return (
                          <td
                            key={n}
                            className={`border border-line px-1.5 py-1.5 text-center ${
                              match
                                ? r.suspectLink
                                  ? 'bg-red-100 text-danger font-bold'
                                  : r.status === 'CONFORME'
                                  ? 'bg-emerald-100 text-ok font-bold'
                                  : 'bg-amber-100 text-warn font-bold'
                                : ''
                            }`}
                          >
                            {match ? (r.suspectLink ? '!' : '●') : ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right Pane: 5-Tab Inspector */}
        <aside className="xl:col-span-3 rounded-lg border border-line bg-surface overflow-hidden">
          {selectedReq ? (
            <>
              <div className="border-b border-line px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-accent">{selectedReq.code}</span>
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${STATUS_STYLE[selectedReq.status]}`}>
                    {STATUS_LABEL[selectedReq.status]}
                  </span>
                </div>
                <h2 className="mt-1 text-sm font-semibold text-ink leading-snug">{selectedReq.title}</h2>
              </div>

              <div className="flex overflow-x-auto border-b border-line bg-surface-muted px-1">
                {(
                  [
                    { id: 'rastreabilidade', label: 'Vínculo' },
                    { id: 'parecer', label: 'Parecer' },
                    { id: 'evidencias', label: `Evid. (${evidences.length})` },
                    { id: 'moc', label: `MOC (${relatedMocs.length})` },
                    { id: 'historico', label: 'Meta' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setInspectorTab(t.id)}
                    className={`shrink-0 border-b-2 px-2.5 py-2 text-[11px] font-medium transition-colors ${
                      inspectorTab === t.id
                        ? 'border-accent text-accent bg-surface'
                        : 'border-transparent text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="p-3.5 text-xs space-y-3 max-h-[430px] overflow-y-auto">
                {inspectorTab === 'rastreabilidade' && (
                  <>
                    {selectedReq.suspectLink && (
                      <div className="rounded border border-red-200 bg-red-50 p-2.5 space-y-1.5">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-danger">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Suspect Link Ativo
                        </div>
                        <p className="text-[11px] text-red-900">{selectedReq.suspectReason}</p>
                        <button
                          type="button"
                          onClick={() => handleClearSuspect(selectedReq)}
                          className="rounded bg-white border border-red-300 px-2 py-1 text-[10px] font-semibold text-danger hover:bg-red-100"
                        >
                          Validar e limpar alerta
                        </button>
                      </div>
                    )}
                    <div>
                      <div className="text-[10px] font-mono uppercase text-ink-muted">Texto do Requisito</div>
                      <p className="mt-1 leading-relaxed text-ink">{selectedReq.text}</p>
                    </div>
                    <div className="rounded border border-line bg-canvas p-2.5 space-y-1">
                      <div className="text-[10px] font-mono uppercase text-ink-muted">Norma / Cláusula de Origem</div>
                      {selectedReq.sourceDocCode ? (
                        <button
                          type="button"
                          onClick={() => onJumpToCitation(selectedReq.sourceDocCode!)}
                          className="font-mono text-xs font-semibold text-accent hover:underline"
                        >
                          {selectedReq.sourceDocCode} {selectedReq.sourceDocVersion || ''} §{selectedReq.sourceClauseNumber || ''}
                        </button>
                      ) : (
                        <span className="text-ink-muted">Não vinculada</span>
                      )}
                    </div>
                  </>
                )}

                {inspectorTab === 'parecer' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between rounded border border-line bg-canvas p-2.5">
                      <span className="text-ink-secondary">Score de Qualidade (QV)</span>
                      <span className="font-mono text-sm font-bold text-ink">{selectedReq.qualityScore.toFixed(1)} / 5.0</span>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono uppercase text-ink-muted">Alegação do Fornecedor</div>
                      <p className="mt-1 rounded border border-line bg-canvas p-2.5 text-ink-secondary">
                        {selectedReq.supplierClaim || 'Nenhuma declaração registrada ainda.'}
                      </p>
                    </div>
                  </div>
                )}

                {inspectorTab === 'evidencias' && (
                  <div className="space-y-3">
                    <form onSubmit={handleAddEvidence} className="rounded border border-line bg-canvas p-2.5 space-y-2">
                      <input
                        type="text"
                        required
                        placeholder="Título do laudo/certificado (ex.: Certificado EN 10204 3.2)"
                        value={evTitle}
                        onChange={(e) => setEvTitle(e.target.value)}
                        className="h-8 w-full rounded border border-line-strong bg-surface px-2 text-xs"
                      />
                      <div className="flex gap-2">
                        <select
                          value={evType}
                          onChange={(e) => setEvType(e.target.value)}
                          className="h-8 flex-1 rounded border border-line-strong bg-surface px-2 text-xs"
                        >
                          <option value="FAT">FAT</option>
                          <option value="SIT">SIT</option>
                          <option value="Certificado 3.1/3.2">Certificado 3.1/3.2</option>
                          <option value="Laudo NACE">Laudo NACE</option>
                          <option value="EPS/RQPS">EPS/RQPS</option>
                        </select>
                        <button
                          type="submit"
                          className="inline-flex h-8 items-center gap-1 rounded bg-accent px-2.5 text-[11px] font-medium text-white"
                        >
                          <Upload className="h-3 w-3" />
                          Registrar
                        </button>
                      </div>
                    </form>
                    {evidences.map((ev) => (
                      <div key={ev.id} className="rounded border border-line p-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-ink">{ev.title}</span>
                          <span className="font-mono text-[9px] text-ink-muted">{ev.type}</span>
                        </div>
                        <div className="mt-1 text-[10px] text-ink-muted">
                          {ev.submittedBy} · {ev.status} · {new Date(ev.submittedAt).toLocaleDateString('pt-BR')}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {inspectorTab === 'moc' && (
                  <div className="space-y-2">
                    {relatedMocs.length === 0 ? (
                      <p className="text-ink-muted">Nenhum desvio (MOC) vinculado a este requisito.</p>
                    ) : (
                      relatedMocs.map((m) => (
                        <div key={m.id} className="rounded border border-amber-200 bg-amber-50/50 p-2.5">
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-semibold text-ink">{m.code}</span>
                            <span className="font-mono text-[10px] text-amber-800">{m.status}</span>
                          </div>
                          <div className="mt-1 font-medium text-ink">{m.title}</div>
                          <div className="mt-1 text-[10px] text-ink-secondary">Risco: {m.riskLevel}</div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {inspectorTab === 'historico' && (
                  <div className="space-y-1.5 font-mono text-[11px]">
                    <div><span className="text-ink-muted">Categoria:</span> {selectedReq.category}</div>
                    <div><span className="text-ink-muted">Verificação:</span> {selectedReq.verificationMethod}</div>
                    <div><span className="text-ink-muted">Responsável:</span> {selectedReq.owner}</div>
                    <div><span className="text-ink-muted">Equipamento:</span> {selectedReq.equipmentCode || '—'}</div>
                    <div><span className="text-ink-muted">Atualizado:</span> {new Date(selectedReq.updatedAt).toLocaleString('pt-BR')}</div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="p-8 text-center text-xs text-ink-muted">
              Selecione um requisito para inspecionar vínculos, evidências e MOCs.
            </div>
          )}
        </aside>
      </div>

      {/* Baselines Freeze & Compare Modal */}
      {blModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setBlModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-lg border border-line bg-surface p-5 shadow-2xl space-y-4 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Gestão de Baselines & Comparação</h2>
              <button type="button" onClick={() => setBlModalOpen(false)} className="text-xs text-ink-muted hover:text-ink">
                Fechar
              </button>
            </div>

            <form onSubmit={handleFreezeBaseline} className="rounded border border-line bg-canvas p-3 space-y-2">
              <div className="text-xs font-semibold text-ink">Congelar Nova Baseline</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Ex.: BL-03 Pré-Fabricação"
                  value={blName}
                  onChange={(e) => setBlName(e.target.value)}
                  className="h-8 rounded border border-line-strong bg-surface px-2 text-xs"
                />
                <input
                  type="text"
                  placeholder="Descrição resumida"
                  value={blDesc}
                  onChange={(e) => setBlDesc(e.target.value)}
                  className="h-8 rounded border border-line-strong bg-surface px-2 text-xs"
                />
              </div>
              <button type="submit" className="inline-flex h-8 items-center gap-1.5 rounded bg-accent px-3 text-xs font-medium text-white">
                <Lock className="h-3 w-3" />
                Congelar Baseline Atual
              </button>
            </form>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-ink">Comparar Duas Baselines</div>
              <div className="flex flex-wrap gap-2">
                <select value={cmpLeft} onChange={(e) => setCmpLeft(e.target.value)} className="h-8 flex-1 rounded border border-line-strong bg-canvas px-2 text-xs">
                  {baselines.map((b) => (
                    <option key={b.id} value={b.id}>{b.name} ({b.requirementCount} reqs)</option>
                  ))}
                </select>
                <select value={cmpRight} onChange={(e) => setCmpRight(e.target.value)} className="h-8 flex-1 rounded border border-line-strong bg-canvas px-2 text-xs">
                  {baselines.map((b) => (
                    <option key={b.id} value={b.id}>{b.name} ({b.requirementCount} reqs)</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleCompareBaselines}
                  className="inline-flex h-8 items-center gap-1 rounded border border-line-strong bg-surface px-3 text-xs font-medium hover:bg-canvas"
                >
                  <GitCompare className="h-3.5 w-3.5" />
                  Comparar
                </button>
              </div>
              {cmpDiffs && (
                <div className="mt-2 rounded border border-line divide-y divide-line max-h-56 overflow-y-auto">
                  {cmpDiffs.length === 0 ? (
                    <div className="p-3 text-xs text-ink-muted">As duas Baselines são idênticas.</div>
                  ) : (
                    cmpDiffs.map((d) => (
                      <div key={d.code} className="p-2.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-ink">{d.code} — {d.title}</span>
                          <span className="font-mono text-[10px] uppercase font-semibold text-accent">{d.changeType}</span>
                        </div>
                        {d.beforeStatus && d.afterStatus && d.beforeStatus !== d.afterStatus && (
                          <div className="mt-1 font-mono text-[10px] text-ink-secondary">
                            Status: {d.beforeStatus} → {d.afterStatus}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import ReactFlow, {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  type Edge,
  type Node,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { BookOpen, CalendarRange, GitCompare, Network, Plus, X } from 'lucide-react';
import type {
  DiffSegment,
  ImpactGraphEdge,
  ImpactGraphNode,
  NormDocument,
  RevisionImpactAssessment,
} from '../../types/platform';
import { computeWordDiff, extractCitedCodes } from '../../utils/normativeEngine';
import { platformApi } from '../../utils/platformApi';

interface LibraryDiffViewProps {
  projectId: string;
  documents: NormDocument[];
  initialDocCode?: string | null;
}

type Mode = 'diff' | 'revisoes' | 'grafo';

interface HoverCardState {
  code: string;
  loading: boolean;
  data?: {
    code: string;
    title: string;
    version: string;
    validity: string;
    sourceGroup: string;
    clause: { clauseNumber: string; title: string; text: string; page: number; obligation: string } | null;
  };
  error?: string;
}

const NODE_COLORS: Record<ImpactGraphNode['kind'], { bg: string; border: string; text: string }> = {
  norma: { bg: '#EFF6FF', border: '#1D4ED8', text: '#1E3A8A' },
  clausula: { bg: '#F8FAFC', border: '#64748B', text: '#334155' },
  requisito: { bg: '#ECFDF5', border: '#15803D', text: '#14532D' },
  equipamento: { bg: '#EEF2FF', border: '#4338CA', text: '#312E81' },
  moc: { bg: '#FFFBEB', border: '#B45309', text: '#78350F' },
};

function layoutGraphNodes(rawNodes: ImpactGraphNode[]): Node[] {
  const columns: Record<ImpactGraphNode['kind'], ImpactGraphNode[]> = {
    norma: [],
    clausula: [],
    requisito: [],
    equipamento: [],
    moc: [],
  };
  for (const n of rawNodes) columns[n.kind].push(n);

  const colOrder: Array<{ kind: ImpactGraphNode['kind']; x: number }> = [
    { kind: 'norma', x: 40 },
    { kind: 'clausula', x: 300 },
    { kind: 'requisito', x: 340 },
    { kind: 'equipamento', x: 640 },
    { kind: 'moc', x: 640 },
  ];

  const out: Node[] = [];
  for (const col of colOrder) {
    const items = columns[col.kind];
    items.forEach((n, idx) => {
      const styleCfg = NODE_COLORS[n.kind];
      const yOffset = col.kind === 'moc' ? 320 + idx * 96 : 40 + idx * 94;
      out.push({
        id: n.id,
        position: { x: col.x, y: yOffset },
        data: {
          label: (
            <div className="text-left">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wide opacity-70">
                {n.kind}
                {n.status === 'SUSPECT' ? ' · SUSPECT' : ''}
              </div>
              <div className="font-mono text-xs font-bold leading-tight">{n.label}</div>
              <div className="text-[10px] opacity-80 truncate max-w-[190px]">{n.sublabel}</div>
            </div>
          ),
        },
        style: {
          background: n.status === 'SUSPECT' ? '#FEF2F2' : styleCfg.bg,
          border: `1.5px solid ${n.status === 'SUSPECT' ? '#B91C1C' : styleCfg.border}`,
          color: n.status === 'SUSPECT' ? '#991B1B' : styleCfg.text,
          borderRadius: 8,
          padding: '8px 10px',
          width: 220,
        },
      });
    });
  }
  return out;
}

export function LibraryDiffView({ projectId, documents, initialDocCode }: LibraryDiffViewProps) {
  const [mode, setMode] = useState<Mode>('diff');
  const [leftDocId, setLeftDocId] = useState<string>('');
  const [rightDocId, setRightDocId] = useState<string>('');
  const [diffSummary, setDiffSummary] = useState<{ equal: number; modified: number; inserted: number; deleted: number } | null>(null);
  const [segments, setSegments] = useState<DiffSegment[]>([]);
  const [diffLoading, setDiffLoading] = useState(false);

  const [graphNodes, setGraphNodes] = useState<ImpactGraphNode[]>([]);
  const [graphEdges, setGraphEdges] = useState<ImpactGraphEdge[]>([]);
  const [graphFilter, setGraphFilter] = useState<string>(initialDocCode || '');
  const [hoverCard, setHoverCard] = useState<HoverCardState | null>(null);

  // Revisões multi-ano (1 a 5 anos)
  const [revisions, setRevisions] = useState<RevisionImpactAssessment[]>([]);
  const [revYear, setRevYear] = useState('1');
  const [revLabel, setRevLabel] = useState('');
  const [revBaselineDocId, setRevBaselineDocId] = useState('');
  const [revTechImpact, setRevTechImpact] = useState('');
  const [revDays, setRevDays] = useState('0');
  const [revCost, setRevCost] = useState('0');
  const [revAddendum, setRevAddendum] = useState(false);
  const [revFeedback, setRevFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (mode !== 'revisoes') return;
    platformApi
      .listProjectRevisions(projectId)
      .then(setRevisions)
      .catch(() => setRevisions([]));
  }, [mode, projectId]);

  const handleSaveRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    setRevFeedback(null);
    try {
      await platformApi.createRevisionAssessment(projectId, {
        yearNumber: Number(revYear) || 1,
        revisionLabel: revLabel,
        documentId: rightDocId || null,
        previousDocId: leftDocId || null,
        baselineDocId: revBaselineDocId || leftDocId || null,
        impactoTecnico: revTechImpact,
        impactoPrazoDias: Number(revDays) || 0,
        impactoFinanceiroEstimado: Number(revCost) || 0,
        currency: 'BRL',
        geraAditivoContratual: revAddendum,
      });
      setRevLabel('');
      setRevTechImpact('');
      setRevDays('0');
      setRevCost('0');
      setRevAddendum(false);
      setRevisions(await platformApi.listProjectRevisions(projectId));
      setRevFeedback({ kind: 'ok', text: 'Avaliação de revisão multi-ano registrada e vinculada ao projeto.' });
    } catch (err) {
      setRevFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Erro ao registrar revisão.' });
    }
  };

  const totalRevDays = revisions.reduce((s, r) => s + Number(r.impactoPrazoDias || 0), 0);
  const totalRevValue = revisions.reduce((s, r) => s + Number(r.impactoFinanceiroEstimado || 0), 0);

  // Pick a meaningful default revision pair (e.g., ANP-SGIP Rev 1 × Rev 2 or N-2752 Rev B × Rev C)
  useEffect(() => {
    if (documents.length < 2 || (leftDocId && rightDocId)) return;
    const byCode = new Map<string, NormDocument[]>();
    for (const d of documents) {
      const list = byCode.get(d.code) || [];
      list.push(d);
      byCode.set(d.code, list);
    }
    const pair = [...byCode.values()].find((list) => list.length >= 2);
    if (pair) {
      const sorted = [...pair].sort((a, b) => a.version.localeCompare(b.version));
      setLeftDocId(sorted[0].id);
      setRightDocId(sorted[sorted.length - 1].id);
    } else {
      setLeftDocId(documents[0].id);
      setRightDocId(documents[1].id);
    }
  }, [documents, leftDocId, rightDocId]);

  useEffect(() => {
    if (!leftDocId || !rightDocId) return;
    setDiffLoading(true);
    platformApi
      .getDiff(leftDocId, rightDocId)
      .then((res) => {
        setDiffSummary(res.summary);
        setSegments(res.segments);
      })
      .catch(() => setSegments([]))
      .finally(() => setDiffLoading(false));
  }, [leftDocId, rightDocId]);

  useEffect(() => {
    if (mode !== 'grafo') return;
    platformApi
      .getGraph(projectId, graphFilter || null)
      .then((res) => {
        setGraphNodes(res.nodes);
        setGraphEdges(res.edges);
      })
      .catch(() => {});
  }, [mode, projectId, graphFilter]);

  const flowNodes = useMemo(() => layoutGraphNodes(graphNodes), [graphNodes]);
  const flowEdges: Edge[] = useMemo(
    () =>
      graphEdges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label,
        animated: Boolean(e.suspect),
        labelStyle: { fontSize: 10, fill: e.suspect ? '#B91C1C' : '#475569', fontFamily: 'IBM Plex Mono, monospace' },
        style: { stroke: e.suspect ? '#B91C1C' : '#64748B', strokeWidth: e.suspect ? 2 : 1.3 },
        markerEnd: { type: MarkerType.ArrowClosed, color: e.suspect ? '#B91C1C' : '#64748B' },
      })),
    [graphEdges]
  );

  const openCitationCard = async (code: string) => {
    setHoverCard({ code, loading: true });
    try {
      const data = await platformApi.lookupClause(code);
      setHoverCard({ code, loading: false, data });
    } catch (err) {
      setHoverCard({ code, loading: false, error: err instanceof Error ? err.message : 'Norma não encontrada.' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-line pb-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">Biblioteca Normativa Viva & Redline Diff</h1>
          <p className="text-xs text-ink-muted">
            Comparação sincronizada entre revisões com destaque por palavra, Hover Cards de citações e grafo de impacto interativo.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-line bg-surface-muted p-0.5">
          <button
            type="button"
            onClick={() => setMode('diff')}
            data-testid="lib-mode-diff"
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium ${
              mode === 'diff' ? 'bg-surface text-ink border border-line shadow-xs' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <GitCompare className="h-3.5 w-3.5" />
            Comparador Redline
          </button>
          <button
            type="button"
            onClick={() => setMode('revisoes')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium ${
              mode === 'revisoes' ? 'bg-surface text-ink border border-line shadow-xs' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <CalendarRange className="h-3.5 w-3.5" />
            Revisões Multi-Ano
          </button>
          <button
            type="button"
            onClick={() => setMode('grafo')}
            data-testid="lib-mode-grafo"
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium ${
              mode === 'grafo' ? 'bg-surface text-ink border border-line shadow-xs' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Network className="h-3.5 w-3.5" />
            Grafo de Impacto
          </button>
        </div>
      </div>

      {mode === 'diff' && (
        <div className="space-y-3">
          {/* Document pickers + summary */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 rounded-lg border border-line bg-surface p-3 items-end">
            <div className="md:col-span-4">
              <label className="block text-[10px] font-mono uppercase tracking-wider text-ink-muted mb-1">
                Base / Revisão Antiga
              </label>
              <select
                value={leftDocId}
                onChange={(e) => setLeftDocId(e.target.value)}
                className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs font-medium"
              >
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} ({d.version}) — {d.validity}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-4">
              <label className="block text-[10px] font-mono uppercase tracking-wider text-ink-muted mb-1">
                Nova Revisão / Proposta
              </label>
              <select
                value={rightDocId}
                onChange={(e) => setRightDocId(e.target.value)}
                className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs font-medium"
              >
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} ({d.version}) — {d.validity}
                  </option>
                ))}
              </select>
            </div>
            {diffSummary && (
              <div className="md:col-span-4 flex flex-wrap gap-2 justify-start md:justify-end text-[11px] font-mono">
                <span className="rounded border border-line bg-surface-muted px-2 py-1 text-ink-secondary">
                  ={diffSummary.equal} iguais
                </span>
                <span className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-amber-800">
                  ~{diffSummary.modified} alteradas
                </span>
                <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-700">
                  +{diffSummary.inserted} novas
                </span>
                <span className="rounded border border-red-200 bg-red-50 px-2 py-1 text-danger">
                  -{diffSummary.deleted} removidas
                </span>
              </div>
            )}
          </div>

          {/* Synchronized split redline */}
          <div className="rounded-lg border border-line bg-surface overflow-hidden">
            <div className="grid grid-cols-2 border-b border-line bg-surface-muted text-[11px] font-semibold text-ink-secondary">
              <div className="px-4 py-2 border-r border-line">Revisão Base (Anterior)</div>
              <div className="px-4 py-2">Nova Revisão (Comparada)</div>
            </div>

            {diffLoading ? (
              <div className="p-8 text-center text-xs text-ink-muted">Calculando diff cláusula por cláusula…</div>
            ) : (
              <div className="divide-y divide-line max-h-[540px] overflow-y-auto diff-scroll">
                {segments.map((seg, i) => {
                  const words = seg.type === 'modify' ? computeWordDiff(seg.leftText, seg.rightText) : [];
                  const cited = extractCitedCodes(`${seg.leftText} ${seg.rightText}`);
                  const rowBg =
                    seg.type === 'insert'
                      ? 'bg-emerald-50/40'
                      : seg.type === 'delete'
                      ? 'bg-red-50/40'
                      : seg.type === 'modify'
                      ? 'bg-amber-50/30'
                      : '';
                  return (
                    <div key={`${seg.clauseNumber}-${i}`} className={`grid grid-cols-1 md:grid-cols-2 text-xs ${rowBg}`}>
                      {/* Left side */}
                      <div className="p-3 md:border-r border-line">
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-mono text-[10px] font-semibold text-ink-muted">
                            §{seg.clauseNumber} {seg.leftPage ? `· p.${seg.leftPage}` : ''}
                          </span>
                          {seg.type === 'delete' && (
                            <span className="font-mono text-[9px] font-semibold uppercase text-danger">Removida</span>
                          )}
                        </div>
                        {seg.type === 'modify' ? (
                          <p className="leading-relaxed text-ink-secondary">
                            {words
                              .filter((w) => w.kind !== 'add')
                              .map((w, idx) => (
                                <span
                                  key={idx}
                                  className={w.kind === 'del' ? 'bg-red-100 text-red-900 line-through px-0.5 rounded' : ''}
                                >
                                  {w.text}{' '}
                                </span>
                              ))}
                          </p>
                        ) : (
                          <p className="leading-relaxed text-ink-secondary">
                            {seg.leftText || <span className="italic text-ink-muted">—</span>}
                          </p>
                        )}
                      </div>

                      {/* Right side */}
                      <div className="p-3 border-t md:border-t-0 border-line">
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-mono text-[10px] font-semibold text-ink-muted">
                            §{seg.clauseNumber} {seg.rightPage ? `· p.${seg.rightPage}` : ''}
                          </span>
                          {seg.type === 'insert' && (
                            <span className="font-mono text-[9px] font-semibold uppercase text-ok">Adicionada</span>
                          )}
                          {seg.type === 'modify' && (
                            <span className="font-mono text-[9px] font-semibold uppercase text-warn">Alterada</span>
                          )}
                        </div>
                        {seg.type === 'modify' ? (
                          <p className="leading-relaxed text-ink">
                            {words
                              .filter((w) => w.kind !== 'del')
                              .map((w, idx) => (
                                <span
                                  key={idx}
                                  className={w.kind === 'add' ? 'bg-emerald-100 text-emerald-900 font-medium px-0.5 rounded' : ''}
                                >
                                  {w.text}{' '}
                                </span>
                              ))}
                          </p>
                        ) : (
                          <p className="leading-relaxed text-ink">
                            {seg.rightText || <span className="italic text-ink-muted">—</span>}
                          </p>
                        )}

                        {cited.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {cited.slice(0, 6).map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => openCitationCard(c)}
                                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent hover:bg-blue-100 transition-colors"
                              >
                                <BookOpen className="h-2.5 w-2.5" />
                                {c}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {mode === 'revisoes' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-lg border border-line bg-surface p-3.5">
              <div className="text-[10px] font-mono uppercase text-ink-muted">Revisões Avaliadas (1–5 Anos)</div>
              <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">{revisions.length}</div>
            </div>
            <div className="rounded-lg border border-line bg-surface p-3.5">
              <div className="text-[10px] font-mono uppercase text-ink-muted">Impacto Acumulado de Prazo</div>
              <div className="mt-1 font-mono text-2xl font-bold text-warn tabular-nums">+{totalRevDays} dias</div>
            </div>
            <div className="rounded-lg border border-line bg-surface p-3.5">
              <div className="text-[10px] font-mono uppercase text-ink-muted">Impacto Financeiro Acumulado</div>
              <div className="mt-1 font-mono text-2xl font-bold text-danger tabular-nums">
                BRL {totalRevValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </div>
            </div>
          </div>

          {revFeedback && (
            <div
              className={`rounded-md border px-3 py-2 text-xs ${
                revFeedback.kind === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-danger'
              }`}
            >
              {revFeedback.text}
            </div>
          )}

          <form onSubmit={handleSaveRevision} className="rounded-lg border border-line bg-surface p-4 space-y-3 text-xs">
            <div className="text-sm font-semibold text-ink">
              Registrar Avaliação de Revisão (vs Revisão Anterior e vs Baseline Rev. 0)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
              <select
                value={revYear}
                onChange={(e) => setRevYear(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2"
              >
                {[1, 2, 3, 4, 5].map((y) => (
                  <option key={y} value={String(y)}>
                    Ano {y}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                placeholder="Revisão (ex.: Rev. 3 / 2027)"
                value={revLabel}
                onChange={(e) => setRevLabel(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2.5 font-mono"
              />
              <select
                value={revBaselineDocId}
                onChange={(e) => setRevBaselineDocId(e.target.value)}
                className="md:col-span-2 h-9 rounded border border-line-strong bg-canvas px-2"
              >
                <option value="">Baseline Rev. 0 (usa doc esquerdo se vazio)</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} ({d.version}) — {d.title}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={2}
              required
              placeholder="Resumo do impacto técnico desta revisão (materiais, normas, ensaios, escopo)…"
              value={revTechImpact}
              onChange={(e) => setRevTechImpact(e.target.value)}
              className="w-full rounded border border-line-strong bg-canvas p-2.5"
            />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 items-center">
              <input
                type="number"
                placeholder="Impacto prazo (dias)"
                value={revDays}
                onChange={(e) => setRevDays(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2.5 font-mono"
              />
              <input
                type="number"
                step="0.01"
                placeholder="Impacto financeiro (BRL)"
                value={revCost}
                onChange={(e) => setRevCost(e.target.value)}
                className="h-9 rounded border border-line-strong bg-canvas px-2.5 font-mono"
              />
              <label className="inline-flex items-center gap-2 text-ink-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={revAddendum}
                  onChange={(e) => setRevAddendum(e.target.checked)}
                />
                Gera Aditivo Contratual
              </label>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex h-8 items-center gap-1.5 rounded bg-accent px-3 font-medium text-white hover:bg-accent-hover"
              >
                <Plus className="h-3.5 w-3.5" />
                Registrar Revisão
              </button>
            </div>
          </form>

          <div className="space-y-2.5">
            {revisions.length === 0 ? (
              <div className="rounded-lg border border-line bg-surface p-8 text-center text-xs text-ink-muted">
                Nenhuma revisão plurianual registrada neste projeto ainda.
              </div>
            ) : (
              revisions.map((r) => (
                <div key={r.id} className="rounded-lg border border-line bg-surface p-4 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                        Ano {r.yearNumber}
                      </span>
                      <span className="font-mono font-semibold text-ink">{r.revisionLabel}</span>
                      {r.geraAditivoContratual && (
                        <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-danger">
                          Gera Aditivo
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-ink-secondary">
                      +{r.impactoPrazoDias}d · {r.currency}{' '}
                      {Number(r.impactoFinanceiroEstimado || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                    </div>
                  </div>
                  <p className="text-ink-secondary leading-relaxed">{r.impactoTecnico}</p>
                  <div className="flex flex-wrap gap-3 font-mono text-[10px] text-ink-muted">
                    <span>
                      vs Anterior: ~{r.diffVsPreviousSummary?.modified || 0} / +{r.diffVsPreviousSummary?.inserted || 0} / -
                      {r.diffVsPreviousSummary?.deleted || 0}
                    </span>
                    <span>
                      vs Baseline Rev. 0: ~{r.diffVsBaselineSummary?.modified || 0} / +
                      {r.diffVsBaselineSummary?.inserted || 0} / -{r.diffVsBaselineSummary?.deleted || 0}
                    </span>
                    <span>Avaliado por {r.assessedBy}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {mode === 'grafo' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2.5">
            <div className="flex items-center gap-2 text-xs text-ink-secondary">
              <span className="font-medium text-ink">Filtrar por norma:</span>
              <input
                type="text"
                placeholder="Ex.: NACE, API-6A, N-2752"
                value={graphFilter}
                onChange={(e) => setGraphFilter(e.target.value)}
                className="h-8 rounded border border-line-strong bg-canvas px-2 text-xs font-mono"
              />
              {graphFilter && (
                <button
                  type="button"
                  onClick={() => setGraphFilter('')}
                  className="text-[11px] text-accent hover:underline"
                >
                  Limpar
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-3 text-[11px] text-ink-secondary">
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-blue-600" /> Norma</span>
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-700" /> Requisito</span>
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-indigo-700" /> BOM</span>
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-amber-700" /> MOC</span>
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-red-700" /> Suspect/Impacto</span>
            </div>
          </div>

          <div className="h-[520px] rounded-lg border border-line bg-surface overflow-hidden">
            <ReactFlow nodes={flowNodes} edges={flowEdges} fitView>
              <Background gap={18} color="#E2E6EC" />
              <MiniMap zoomable pannable />
              <Controls />
            </ReactFlow>
          </div>
        </div>
      )}

      {/* Citation Hover Card Modal */}
      {hoverCard && (
        <div
          className="fixed bottom-4 right-4 z-50 w-96 max-w-[92vw] rounded-lg border border-line-strong bg-surface p-4 shadow-xl"
          role="dialog"
          aria-label={`Referência normativa ${hoverCard.code}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">Hover Card Normativo</div>
              <div className="font-mono text-sm font-semibold text-accent">{hoverCard.code}</div>
            </div>
            <button
              type="button"
              onClick={() => setHoverCard(null)}
              aria-label="Fechar referência"
              className="rounded p-1 text-ink-muted hover:bg-surface-muted"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {hoverCard.loading ? (
            <p className="mt-3 text-xs text-ink-muted">Consultando cláusula indexada…</p>
          ) : hoverCard.error ? (
            <p className="mt-3 text-xs text-danger">{hoverCard.error}</p>
          ) : hoverCard.data ? (
            <div className="mt-2 space-y-2 text-xs">
              <div className="font-semibold text-ink">{hoverCard.data.title}</div>
              <div className="flex gap-2 font-mono text-[10px] text-ink-muted">
                <span>{hoverCard.data.version}</span>
                <span>·</span>
                <span>{hoverCard.data.validity}</span>
                <span>·</span>
                <span>{hoverCard.data.sourceGroup}</span>
              </div>
              {hoverCard.data.clause && (
                <div className="rounded border border-line bg-canvas p-2.5">
                  <div className="font-mono text-[10px] font-semibold text-ink-secondary">
                    §{hoverCard.data.clause.clauseNumber} {hoverCard.data.clause.title} · p.{hoverCard.data.clause.page}
                  </div>
                  <p className="mt-1 text-[11px] text-ink-secondary leading-relaxed">
                    {hoverCard.data.clause.text}
                  </p>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

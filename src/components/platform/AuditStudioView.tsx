import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  FileSearch2,
  Play,
  Scale,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  AuditFindingRecord,
  AuditRun,
  AuthUser,
  ComplianceStatus,
  NormDocument,
} from '../../types/platform';
import { fileToBase64, platformApi } from '../../utils/platformApi';
import { Gate2CommercialPanel } from './Gate2CommercialPanel';

interface AuditStudioViewProps {
  projectId: string;
  currentUser: AuthUser | null;
  documents: NormDocument[];
  onMocCreated: () => void;
  onJumpToCitation: (docCode: string) => void;
}

const STATUS_META: Record<ComplianceStatus, { label: string; badge: string; highlight: string; border: string }> = {
  CONFORME: {
    label: 'Conforme',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    highlight: 'bg-emerald-50/40 border-l-emerald-500',
    border: 'border-emerald-200',
  },
  PARCIALMENTE_CONFORME: {
    label: 'Ambíguo / Parcial',
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
    highlight: 'bg-amber-50/60 border-l-amber-500',
    border: 'border-amber-200',
  },
  NAO_CONFORME: {
    label: 'Não Conforme',
    badge: 'bg-red-50 text-danger border-red-200',
    highlight: 'bg-red-50/60 border-l-red-600',
    border: 'border-red-200',
  },
  CONFLITO_NORMATIVO: {
    label: 'Conflito Normativo',
    badge: 'bg-rose-100 text-rose-900 border-rose-300',
    highlight: 'bg-rose-50/70 border-l-rose-700',
    border: 'border-rose-300',
  },
  AUSENTE: {
    label: 'Omissão / Ausente',
    badge: 'bg-blue-50 text-added border-blue-200',
    highlight: 'bg-blue-50/60 border-l-blue-600',
    border: 'border-blue-200',
  },
};

export function AuditStudioView({
  projectId,
  currentUser,
  documents,
  onMocCreated,
  onJumpToCitation,
}: AuditStudioViewProps) {
  const [studioTab, setStudioTab] = useState<'tecnica' | 'gate2'>('tecnica');
  const [runs, setRuns] = useState<AuditRun[]>([]);
  const [activeRun, setActiveRun] = useState<AuditRun | null>(null);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'todos' | 'nao_conforme' | 'ambiguo' | 'conflito' | 'conforme'>('todos');

  // Run panel
  const [runnerOpen, setRunnerOpen] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [pasteText, setPasteText] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [enrichWithAi, setEnrichWithAi] = useState(false);
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Justification modal for Falso Positivo / MOC
  const [decisionModal, setDecisionModal] = useState<{
    finding: AuditFindingRecord;
    decision: 'falso_positivo' | 'moc_aberto';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');

  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setFeedback({ kind, text });
    setTimeout(() => setFeedback((curr) => (curr?.text === text ? null : curr)), 4500);
  };

  const loadRuns = async (pickId?: string) => {
    const list = await platformApi.listAudits(projectId);
    setRuns(list);
    const targetId = pickId || activeRun?.id || list[0]?.id;
    if (targetId) {
      const full = await platformApi.getAuditRun(targetId);
      setActiveRun(full);
      setSelectedFindingId(full.findings?.[0]?.id || null);
    } else {
      setActiveRun(null);
    }
  };

  useEffect(() => {
    loadRuns().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const findings = useMemo(() => activeRun?.findings || [], [activeRun]);
  const filteredFindings = useMemo(() => {
    if (filter === 'todos') return findings;
    if (filter === 'nao_conforme') return findings.filter((f) => f.status === 'NAO_CONFORME' || f.status === 'AUSENTE');
    if (filter === 'ambiguo') return findings.filter((f) => f.status === 'PARCIALMENTE_CONFORME' || f.issues.length > 0);
    if (filter === 'conflito') return findings.filter((f) => f.status === 'CONFLITO_NORMATIVO');
    return findings.filter((f) => f.status === 'CONFORME');
  }, [findings, filter]);

  const handleSelectRun = async (runId: string) => {
    const full = await platformApi.getAuditRun(runId);
    setActiveRun(full);
    setSelectedFindingId(full.findings?.[0]?.id || null);
  };

  const handleRunAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setFeedback(null);
    try {
      let contentBase64: string | undefined;
      let fileName: string | undefined;
      if (uploadFile) {
        contentBase64 = await fileToBase64(uploadFile);
        fileName = uploadFile.name;
      }
      const res = await platformApi.runAudit({
        projectId,
        documentId: !uploadFile && !pasteText.trim() && selectedDocId ? selectedDocId : undefined,
        documentName: pasteText.trim() ? 'Especificação Colada Manualmente' : undefined,
        rawText: !uploadFile && pasteText.trim() ? pasteText : undefined,
        fileName,
        contentBase64,
        enrichWithAi,
      });
      setRunnerOpen(false);
      setPasteText('');
      setUploadFile(null);
      await loadRuns(res.runId);
      showToast(
        'ok',
        `Auditoria concluída: ${res.totalClauses} cláusula(s), score ${res.overallQualityScore}/5, conformidade ${res.complianceRate}%.`
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Falha ao executar auditoria.');
    } finally {
      setRunning(false);
    }
  };

  const submitDecision = async (findingId: string, decision: 'aceito' | 'moc_aberto' | 'falso_positivo', note?: string) => {
    try {
      const res = await platformApi.decideFinding(findingId, decision, note);
      if (activeRun) {
        const refreshed = await platformApi.getAuditRun(activeRun.id);
        setActiveRun(refreshed);
      }
      if (decision === 'moc_aberto') {
        onMocCreated();
        showToast('ok', `MOC aberto automaticamente e vinculado ao achado (${res.linkedMocId?.slice(0, 10) || 'OK'}).`);
      } else {
        showToast('ok', `Decisão "${decision}" registrada na trilha imutável.`);
      }
      setDecisionModal(null);
      setDecisionNote('');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro ao registrar decisão.');
    }
  };

  const handleSaveRecurringFromFinding = async (f: AuditFindingRecord) => {
    try {
      await platformApi.createRecurring({
        titulo: `Achado Auditoria: ${f.trechoDocumentoUsuario.slice(0, 70)}`,
        categoria: 'NORMA_TECNICA',
        normasRelacionadas: f.normaReferenciaCodigo ? [f.normaReferenciaCodigo] : [],
        perguntaOuClausulaGatilho: f.trechoDocumentoUsuario,
        parecerValidado: f.sugestaoCorrecao || f.justificativaTecnica,
        projetoOrigemId: projectId,
        origemTipo: 'AUDITORIA',
        origemRefId: f.id,
      });
      showToast('ok', 'Achado salvo na Base de Questões Recorrentes (rascunho para homologação).');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro ao salvar questão recorrente.');
    }
  };

  const jumpToFinding = (id: string) => {
    setSelectedFindingId(id);
    const el = cardRefs.current[id];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const scorePct = Math.round(((activeRun?.overallQualityScore || 0) / 5) * 100);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-line pb-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">Estúdio de Auditoria (Qualidade & Compliance)</h1>
          <p className="text-xs text-ink-muted">
            Motor determinístico de qualidade de requisitos (1–5) e confronto normativo offline-first com enriquecimento IA opcional.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-md border border-line bg-surface-muted p-0.5">
            <button
              type="button"
              onClick={() => setStudioTab('tecnica')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium ${
                studioTab === 'tecnica' ? 'bg-surface text-ink border border-line shadow-xs' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <FileSearch2 className="h-3.5 w-3.5" />
              Auditoria Técnica
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('gate2')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium ${
                studioTab === 'gate2' ? 'bg-surface text-ink border border-line shadow-xs' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Scale className="h-3.5 w-3.5" />
              Gate 2 / Gate 3 Comercial
            </button>
          </div>

          {studioTab === 'tecnica' && (
            <>
              <select
                aria-label="Selecionar execução de auditoria"
                value={activeRun?.id || ''}
                onChange={(e) => handleSelectRun(e.target.value)}
                className="h-9 max-w-[240px] rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.documentName} ({r.overallQualityScore.toFixed(1)}/5)
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setRunnerOpen((v) => !v)}
                data-testid="new-audit-run-btn"
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
              >
                <Play className="h-3.5 w-3.5" />
                Nova Auditoria
              </button>
            </>
          )}
        </div>
      </div>

      {studioTab === 'gate2' && (
        <Gate2CommercialPanel
          projectId={projectId}
          currentUser={currentUser}
          onBaselineFrozen={onMocCreated}
        />
      )}

      {/* Feedback */}
      {studioTab === 'tecnica' && feedback && (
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

      {studioTab === 'tecnica' && (
      <>

      {/* New Audit Runner Drawer */}
      {runnerOpen && (
        <form onSubmit={handleRunAudit} className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Executar Nova Auditoria Documental</h2>
            <button type="button" onClick={() => setRunnerOpen(false)} className="text-ink-muted hover:text-ink">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-ink-secondary mb-1">
                Escolher documento já indexado
              </label>
              <select
                value={selectedDocId}
                onChange={(e) => setSelectedDocId(e.target.value)}
                className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
              >
                <option value="">— Selecionar da biblioteca —</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} ({d.version}) — {d.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-secondary mb-1">
                Ou enviar arquivo (PDF, DOCX, XLSX, TXT/MD)
              </label>
              <div className="flex items-center gap-2">
                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-canvas px-3 text-xs font-medium text-ink-secondary hover:text-ink">
                  <Upload className="h-3.5 w-3.5" />
                  {uploadFile ? uploadFile.name : 'Anexar arquivo'}
                  <input
                    type="file"
                    accept=".pdf,.docx,.xlsx,.txt,.md"
                    className="hidden"
                    onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                  />
                </label>
                {uploadFile && (
                  <button
                    type="button"
                    onClick={() => setUploadFile(null)}
                    className="text-[11px] text-danger hover:underline"
                  >
                    Remover
                  </button>
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-ink-secondary mb-1">
              Ou colar cláusulas técnicas diretamente
            </label>
            <textarea
              rows={3}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Ex.: 1.1 O corpo da válvula deve suportar pressão aproximada de 12.000 psi e dureza máxima de 28 HRC em ambiente com H2S."
              className="w-full rounded-md border border-line-strong bg-canvas p-2.5 text-xs font-mono"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={enrichWithAi}
                onChange={(e) => setEnrichWithAi(e.target.checked)}
                className="rounded border-line-strong"
              />
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              Enriquecer justificativas via IA (provedor padrão em Administração → IA & Copilot)
            </label>
            <button
              type="submit"
              disabled={running}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-4 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? 'Auditando cláusulas…' : 'Iniciar Auditoria'}
            </button>
          </div>
        </form>
      )}

      {/* Split-screen QVscribe Workspace (65% Doc / 35% Findings) */}
      {activeRun ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left 65% (7 cols on 12): Document with inline clickable highlights */}
          <section className="xl:col-span-7 rounded-lg border border-line bg-surface overflow-hidden">
            <div className="flex items-center justify-between border-b border-line bg-surface-muted px-4 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-ink truncate">{activeRun.documentName}</div>
                <div className="font-mono text-[10px] text-ink-muted">
                  Executado por {activeRun.executedBy} · {new Date(activeRun.executedAt).toLocaleString('pt-BR')}
                  {activeRun.aiEnriched ? ' · IA Enriquecida' : ' · Motor Determinístico Offline'}
                </div>
              </div>
              <span className="font-mono text-[11px] font-semibold text-ink-secondary tabular-nums">
                {findings.length} cláusulas
              </span>
            </div>

            <div className="divide-y divide-line max-h-[620px] overflow-y-auto diff-scroll">
              {findings.map((f) => {
                const meta = STATUS_META[f.status];
                const isSelected = selectedFindingId === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => jumpToFinding(f.id)}
                    className={`w-full text-left px-4 py-3.5 border-l-4 transition-colors ${meta.highlight} ${
                      isSelected ? 'ring-1 ring-inset ring-accent/40' : 'hover:bg-canvas/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] font-semibold text-ink-muted">
                          #{f.clauseIndex} · p.{f.pagina}
                        </span>
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}>
                          {meta.label}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] font-semibold text-ink-secondary tabular-nums">
                        QV {f.scoreQualidade.toFixed(1)}/5
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-ink">{f.trechoDocumentoUsuario}</p>
                    {f.issues.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {f.issues.map((iss, idx) => (
                          <span
                            key={idx}
                            className="rounded border border-amber-300/70 bg-white px-1.5 py-0.5 font-mono text-[9px] text-amber-900"
                          >
                            {iss.kind}: “{iss.token}”
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Right 35% (5 cols on 12): Score Gauge + Filters + HITL Cards */}
          <section className="xl:col-span-5 space-y-3">
            {/* Quality Score & KPIs */}
            <div className="rounded-lg border border-line bg-surface p-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                    Qualidade Média (QVscribe)
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="font-mono text-2xl font-bold text-ink tabular-nums">
                      {activeRun.overallQualityScore.toFixed(1)}
                    </span>
                    <span className="font-mono text-xs text-ink-muted">/ 5.0</span>
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">Conformidade</div>
                  <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
                    {activeRun.complianceRate}%
                  </div>
                </div>
              </div>

              <div className="mt-3 h-2 w-full rounded-full bg-surface-muted overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    activeRun.overallQualityScore >= 4
                      ? 'bg-ok'
                      : activeRun.overallQualityScore >= 2.8
                      ? 'bg-warn'
                      : 'bg-danger'
                  }`}
                  style={{ width: `${scorePct}%` }}
                />
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 text-center font-mono text-[10px]">
                <div className="rounded border border-red-200 bg-red-50/70 py-1.5 text-danger">
                  <div className="font-bold text-xs tabular-nums">{activeRun.nonConformingCount}</div>
                  Não conf.
                </div>
                <div className="rounded border border-amber-200 bg-amber-50/70 py-1.5 text-amber-800">
                  <div className="font-bold text-xs tabular-nums">{activeRun.ambiguousCount}</div>
                  Ambíguas
                </div>
                <div className="rounded border border-rose-200 bg-rose-50/70 py-1.5 text-rose-900">
                  <div className="font-bold text-xs tabular-nums">{activeRun.conflictCount}</div>
                  Conflitos
                </div>
              </div>
            </div>

            {/* Filter chips */}
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'nao_conforme', label: 'Não Conformes' },
                  { id: 'conflito', label: 'Conflitos' },
                  { id: 'ambiguo', label: 'Ambíguos' },
                  { id: 'conforme', label: 'Conformes' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setFilter(c.id)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    filter === c.id
                      ? 'border-ink bg-ink text-white'
                      : 'border-line bg-surface text-ink-secondary hover:text-ink'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {/* Finding Cards */}
            <div className="space-y-2.5 max-h-[480px] overflow-y-auto diff-scroll pr-1">
              {filteredFindings.map((f) => {
                const meta = STATUS_META[f.status];
                const isSelected = selectedFindingId === f.id;
                return (
                  <div
                    key={f.id}
                    ref={(el) => {
                      cardRefs.current[f.id] = el;
                    }}
                    onClick={() => setSelectedFindingId(f.id)}
                    className={`rounded-lg border bg-surface p-3.5 text-xs transition-all cursor-pointer ${
                      isSelected ? 'border-accent ring-1 ring-accent/30' : 'border-line hover:border-line-strong'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badge}`}>
                        {f.status === 'CONFORME' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : f.status === 'NAO_CONFORME' || f.status === 'CONFLITO_NORMATIVO' ? (
                          <AlertOctagon className="h-3 w-3" />
                        ) : (
                          <AlertTriangle className="h-3 w-3" />
                        )}
                        {meta.label}
                      </span>
                      <span className="font-mono text-[10px] text-ink-muted">
                        #{f.clauseIndex} · Conf. {Math.round(f.nivelConfianca * 100)}%
                      </span>
                    </div>

                    {f.justificativaTecnica.startsWith('[QUESTAO_RECORRENTE:') && (
                      <div className="mt-2 rounded border border-purple-200 bg-purple-50/70 px-2.5 py-1.5 text-[11px] font-medium text-purple-900">
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <BookMarked className="h-3 w-3" />
                          Questão Recorrente Encontrada
                        </span>
                        <div className="font-normal mt-0.5">
                          {f.justificativaTecnica.match(/^\[QUESTAO_RECORRENTE:\s*([^\]]+)\]/)?.[1] || ''}
                        </div>
                      </div>
                    )}

                    <p className="mt-2 text-ink-secondary leading-relaxed">
                      {f.justificativaTecnica.replace(/^\[QUESTAO_RECORRENTE:[^\]]+\]\s*/, '')}
                    </p>

                    {f.normaReferenciaCodigo && (
                      <div className="mt-2 rounded border border-line bg-canvas px-2.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onJumpToCitation(f.normaReferenciaCodigo!);
                            }}
                            className="font-mono text-[11px] font-semibold text-accent hover:underline"
                          >
                            {f.normaReferenciaCodigo} {f.normaReferenciaVersao || ''} §{f.normaReferenciaClausula || ''}
                          </button>
                          {f.normaPrecedenciaRank && (
                            <span className="font-mono text-[9px] text-ink-muted">
                              Precedência P{f.normaPrecedenciaRank}
                            </span>
                          )}
                        </div>
                        {f.normaReferenciaTexto && (
                          <p className="mt-1 text-[11px] text-ink-secondary line-clamp-2">{f.normaReferenciaTexto}</p>
                        )}
                      </div>
                    )}

                    {f.sugestaoCorrecao && (
                      <div className="mt-2 text-[11px]">
                        <span className="font-semibold text-ink">Recomendação: </span>
                        <span className="text-ink-secondary">{f.sugestaoCorrecao}</span>
                      </div>
                    )}

                    {/* Human-in-the-loop actions */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
                      {f.decision !== 'pendente' ? (
                        <span className="font-mono text-[10px] font-semibold text-ink-secondary">
                          Decisão: {f.decision} ({f.decidedBy})
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              submitDecision(f.id, 'aceito');
                            }}
                            className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100"
                          >
                            Aceitar
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDecisionNote('');
                              setDecisionModal({ finding: f, decision: 'moc_aberto' });
                            }}
                            className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                          >
                            Abrir MOC
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDecisionNote('');
                              setDecisionModal({ finding: f, decision: 'falso_positivo' });
                            }}
                            className="rounded border border-line bg-canvas px-2 py-1 text-[10px] font-semibold text-ink-secondary hover:bg-surface-muted"
                          >
                            Falso Positivo
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSaveRecurringFromFinding(f);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-purple-200 bg-purple-50 px-2 py-1 text-[10px] font-medium text-purple-800 hover:bg-purple-100"
                      >
                        <BookMarked className="h-3 w-3" />
                        Salvar como Questão Recorrente
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      ) : (
        <div className="rounded-lg border border-line bg-surface p-10 text-center text-xs text-ink-muted">
          Nenhuma auditoria executada neste projeto. Clique em “Nova Auditoria” para avaliar uma especificação.
        </div>
      )}

      {/* Decision Justification Modal */}
      {decisionModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setDecisionModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-lg border border-line bg-surface p-4 shadow-2xl space-y-3"
          >
            <h2 className="text-sm font-semibold text-ink">
              {decisionModal.decision === 'moc_aberto'
                ? 'Abrir Desvio Técnico (MOC)'
                : 'Registrar Falso Positivo (Justificativa Obrigatória)'}
            </h2>
            <p className="text-xs text-ink-secondary line-clamp-2">{decisionModal.finding.trechoDocumentoUsuario}</p>
            <textarea
              rows={3}
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder={
                decisionModal.decision === 'moc_aberto'
                  ? 'Descreva a justificativa técnica para abertura do MOC…'
                  : 'Justifique tecnicamente por que o alerta é um falso positivo (mín. 5 caracteres)…'
              }
              className="w-full rounded-md border border-line-strong bg-canvas p-2.5 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDecisionModal(null)}
                className="h-8 rounded border border-line px-3 text-xs text-ink-secondary"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() =>
                  submitDecision(decisionModal.finding.id, decisionModal.decision, decisionNote)
                }
                className="h-8 rounded bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
              >
                Confirmar Registro
              </button>
            </div>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}

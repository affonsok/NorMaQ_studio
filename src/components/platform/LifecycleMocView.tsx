import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  Circle,
  Download,
  FileCheck2,
  Plus,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  ROLE_LABELS,
  type AuthUser,
  type DeviationRecordType,
  type MocRecord,
  type MocStatus,
  type ProjectSummary,
  type RiskLevel,
  type StageOverview,
} from '../../types/platform';
import { platformApi } from '../../utils/platformApi';

interface LifecycleMocViewProps {
  project: ProjectSummary;
  mode: 'projetos' | 'moc';
  currentUser: AuthUser | null;
  onRefreshGlobal: () => void;
}

const RECORD_TYPE_LABELS: Record<DeviationRecordType, string> = {
  CONCESSAO_TECNICA: 'Concessão Técnica (MOC)',
  RNC_INTERNA_FORNECEDOR: 'RNC Interna / Fornecedor',
  ADITIVO_PRAZO_VALOR: 'Aditivo de Prazo / Valor',
};

const RISK_STYLE: Record<RiskLevel, string> = {
  Crítico: 'bg-red-50 text-danger border-red-200',
  Alto: 'bg-amber-50 text-amber-800 border-amber-200',
  Médio: 'bg-blue-50 text-added border-blue-200',
  Baixo: 'bg-slate-100 text-slate-700 border-slate-200',
};

const MOC_STATUS_STYLE: Record<MocStatus, string> = {
  Aberto: 'bg-amber-50 text-amber-800 border-amber-200',
  'Em Análise de Risco': 'bg-blue-50 text-accent border-blue-200',
  Aprovado: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Aprovado com Condições': 'bg-teal-50 text-teal-800 border-teal-200',
  Rejeitado: 'bg-red-50 text-danger border-red-200',
  Encerrado: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function LifecycleMocView({ project, mode, currentUser, onRefreshGlobal }: LifecycleMocViewProps) {
  const [currentStage, setCurrentStage] = useState<number>(project.currentStage);
  const [selectedStage, setSelectedStage] = useState<number>(project.currentStage);
  const [compliancePct, setCompliancePct] = useState(0);
  const [totalReqs, setTotalReqs] = useState(0);
  const [conformingReqs, setConformingReqs] = useState(0);
  const [stages, setStages] = useState<StageOverview[]>([]);
  const [mocs, setMocs] = useState<MocRecord[]>([]);

  const [newMocOpen, setNewMocOpen] = useState(false);
  const [mocType, setMocType] = useState<DeviationRecordType>('CONCESSAO_TECNICA');
  const [mocTitle, setMocTitle] = useState('');
  const [mocNormRef, setMocNormRef] = useState('NACE-MR0175 §5.1');
  const [mocJustification, setMocJustification] = useState('');
  const [mocMitigation, setMocMitigation] = useState('');
  const [mocRisk, setMocRisk] = useState<RiskLevel>('Alto');
  const [mocImpactDays, setMocImpactDays] = useState('0');
  const [mocImpactValue, setMocImpactValue] = useState('0');
  const [mocLinkedDiffId, setMocLinkedDiffId] = useState('');

  const [signModal, setSignModal] = useState<{ moc: MocRecord; targetStatus: MocStatus } | null>(null);
  const [conditions, setConditions] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const canApprove =
    currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'DIRETORIA_APROVADOR';

  const notify = (kind: 'ok' | 'err', text: string) => {
    setFeedback({ kind, text });
    setTimeout(() => setFeedback((c) => (c?.text === text ? null : c)), 4800);
  };

  const loadData = async () => {
    const [sg, m] = await Promise.all([
      platformApi.getStageGates(project.id),
      platformApi.listMocs(project.id),
    ]);
    setCurrentStage(sg.currentStage);
    setSelectedStage((prev) => prev || sg.currentStage);
    setCompliancePct(sg.compliancePct);
    setTotalReqs(sg.totalRequirements);
    setConformingReqs(sg.conformingRequirements);
    setStages(sg.stages);
    setMocs(m);
  };

  useEffect(() => {
    loadData().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const activeStageObj = stages.find((s) => s.stageNumber === selectedStage) || stages[0];

  const handleToggleCheck = async (checkId: string, completed: boolean) => {
    try {
      await platformApi.toggleStageCheck(checkId, completed);
      await loadData();
      notify('ok', completed ? 'Item do gate concluído.' : 'Item reaberto para revisão.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Sem permissão.');
    }
  };

  const handleAdvanceStage = async (stageNum: number) => {
    try {
      await platformApi.changeProjectStage(project.id, stageNum);
      await loadData();
      onRefreshGlobal();
      notify('ok', `Projeto posicionado na Fase ${stageNum}.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Apenas Diretoria / Aprovador ou Super Admin podem avançar fase.');
    }
  };

  const handleCreateMoc = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await platformApi.createMoc(project.id, {
        title: mocTitle,
        recordType: mocType,
        linkedDiffId: mocLinkedDiffId || null,
        impactDays: Number(mocImpactDays) || 0,
        impactValue: Number(mocImpactValue) || 0,
        currency: project.currency || 'BRL',
        normRef: mocNormRef,
        justification: mocJustification,
        mitigationPlan: mocMitigation || undefined,
        riskLevel: mocRisk,
      });
      setMocTitle('');
      setMocJustification('');
      setMocMitigation('');
      setMocImpactDays('0');
      setMocImpactValue('0');
      setMocLinkedDiffId('');
      setNewMocOpen(false);
      await loadData();
      onRefreshGlobal();
      notify('ok', `${res.code} (${RECORD_TYPE_LABELS[mocType]}) registrado com sucesso.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Erro ao registrar ocorrência.');
    }
  };

  const handleSaveMocRecurring = async (m: MocRecord) => {
    try {
      await platformApi.createRecurring({
        titulo: `${m.code}: ${m.title}`,
        categoria: 'DESVIO_ACEITO',
        clienteReferencia: project.clientName || project.operator || '',
        normasRelacionadas: m.normRef ? [m.normRef] : [],
        perguntaOuClausulaGatilho: m.justification,
        parecerValidado: m.conditions || m.mitigationPlan || m.justification,
        impactoTipicoPrazo: m.impactDays > 0 ? `+${m.impactDays} dias` : m.impactSchedule,
        impactoTipicoCusto: m.impactValue > 0 ? `${m.currency} ${m.impactValue}` : m.impactCost,
        projetoOrigemId: project.id,
        origemTipo: m.recordType,
        origemRefId: m.id,
      });
      notify('ok', `${m.code} salvo na Base de Questões Recorrentes.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Erro ao salvar questão recorrente.');
    }
  };

  const handleTransition = async (mocId: string, status: MocStatus, cond?: string) => {
    try {
      const res = await platformApi.transitionMoc(mocId, status, cond);
      setSignModal(null);
      setConditions('');
      await loadData();
      onRefreshGlobal();
      notify(
        'ok',
        `${res.code} → ${res.status}${res.signatureHash ? ` · Assinatura SHA-256: ${res.signatureHash.slice(0, 14)}…` : ''}`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Permissão negada para esta transição.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-line pb-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">
            {mode === 'projetos' ? `${project.name} — Ciclo de Vida & Data Book` : 'Desvios, RNC e Aditivos'}
          </h1>
          <p className="text-xs text-ink-muted font-mono">
            {project.code} · {project.clientName || project.operator || '—'} · Gate {currentStage}/7 · {project.revisionsCount} rev.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              platformApi
                .downloadDataBook(project.id, 'html', project.code)
                .catch((err) => notify('err', err instanceof Error ? err.message : 'Erro ao exportar Data Book.'))
            }
            className="inline-flex h-8 whitespace-nowrap items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink hover:bg-canvas"
          >
            <Download className="h-3.5 w-3.5 text-accent" />
            Data Book ANP
          </button>
          <button
            type="button"
            onClick={() =>
              platformApi
                .downloadDataBook(project.id, 'csv', project.code)
                .catch((err) => notify('err', err instanceof Error ? err.message : 'Erro ao exportar CSV.'))
            }
            className="inline-flex h-8 whitespace-nowrap items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-secondary hover:bg-canvas"
          >
            CSV
          </button>
          <button
            type="button"
            onClick={() =>
              platformApi
                .downloadDataBook(project.id, 'json', project.code)
                .catch((err) => notify('err', err instanceof Error ? err.message : 'Erro ao exportar JSON.'))
            }
            className="inline-flex h-8 whitespace-nowrap items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-secondary hover:bg-canvas"
          >
            JSON
          </button>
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

      {/* Executive KPIs */}
      {mode === 'projetos' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-line bg-surface p-3.5">
              <div className="text-[10px] font-mono uppercase text-ink-muted">Fase Atual</div>
              <div className="mt-1 font-mono text-xl font-bold text-ink tabular-nums">Gate {currentStage} / 7</div>
              <div className="text-[11px] text-ink-secondary mt-0.5">{stages[currentStage - 1]?.shortName || '—'}</div>
            </div>
            <div className="rounded-lg border border-line bg-surface p-3.5">
              <div className="text-[10px] font-mono uppercase text-ink-muted">Conformidade Global</div>
              <div className="mt-1 font-mono text-xl font-bold text-ok tabular-nums">{compliancePct}%</div>
              <div className="text-[11px] text-ink-secondary mt-0.5 tabular-nums">
                {conformingReqs} de {totalReqs} requisitos
              </div>
            </div>
            <div className="rounded-lg border border-line bg-surface p-3.5">
              <div className="text-[10px] font-mono uppercase text-ink-muted">MOCs em Aberto</div>
              <div className="mt-1 font-mono text-xl font-bold text-warn tabular-nums">
                {mocs.filter((m) => !['Aprovado', 'Aprovado com Condições', 'Encerrado', 'Rejeitado'].includes(m.status)).length}
              </div>
              <div className="text-[11px] text-ink-secondary mt-0.5">Total registrado: {mocs.length}</div>
            </div>
            <div className="rounded-lg border border-line bg-surface p-3.5">
              <div className="text-[10px] font-mono uppercase text-ink-muted">Baseline Ativa</div>
              <div className="mt-1 text-sm font-semibold text-ink truncate">
                {project.activeBaselineName || 'Nenhuma'}
              </div>
              <div className="text-[11px] text-ink-secondary mt-0.5">{project.operator}</div>
            </div>
          </div>

          {/* 7 Stage-Gate Timeline */}
          <section className="rounded-lg border border-line bg-surface p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Esteira de Ciclo de Vida (7 Stage-Gates)</h2>
              {selectedStage !== currentStage && canApprove && (
                <button
                  type="button"
                  onClick={() => handleAdvanceStage(selectedStage)}
                  className="rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover"
                >
                  Mover projeto para Gate {selectedStage}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              {stages.map((st) => {
                const isCurrent = st.stageNumber === currentStage;
                const isSelected = st.stageNumber === selectedStage;
                return (
                  <button
                    key={st.stageNumber}
                    type="button"
                    onClick={() => setSelectedStage(st.stageNumber)}
                    className={`rounded-md border p-2.5 text-left transition-colors ${
                      isSelected
                        ? 'border-accent bg-blue-50/70'
                        : isCurrent
                        ? 'border-slate-900 bg-surface'
                        : 'border-line bg-canvas hover:border-line-strong'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] font-bold text-ink-muted">G{st.stageNumber}</span>
                      <span className="font-mono text-[10px] font-semibold text-ink tabular-nums">
                        {st.completionPct}%
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-semibold text-ink truncate">{st.shortName}</div>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-surface-muted overflow-hidden">
                      <div
                        className={`h-full ${st.completionPct === 100 ? 'bg-ok' : 'bg-accent'}`}
                        style={{ width: `${st.completionPct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Stage Checklist */}
            {activeStageObj && (
              <div className="border-t border-line pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink">
                    Checklist — {activeStageObj.name}
                  </span>
                  <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                    {activeStageObj.completedChecks}/{activeStageObj.totalChecks} concluídos
                  </span>
                </div>
                {activeStageObj.checks.length === 0 ? (
                  <div className="text-xs text-ink-muted py-3">
                    Nenhum item configurado para esta fase ainda.
                  </div>
                ) : (
                  <div className="divide-y divide-line rounded-md border border-line">
                    {activeStageObj.checks.map((chk) => (
                      <button
                        key={chk.id}
                        type="button"
                        onClick={() => handleToggleCheck(chk.id, !chk.completed)}
                        className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-canvas"
                      >
                        {chk.completed ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
                        ) : (
                          <Circle className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className={`text-xs font-medium ${chk.completed ? 'text-ink-secondary line-through' : 'text-ink'}`}>
                            {chk.label}
                          </div>
                          <div className="text-[10px] font-mono text-ink-muted">
                            Responsável: {chk.ownerRole}
                            {chk.evidenceNote ? ` · ${chk.evidenceNote}` : ''}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}

      {/* MOC Section (visible on both views, primary on 'moc') */}
      <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">Concessões Técnicas (MOC), RNC e Aditivos Contratuais</h2>
            <p className="text-[11px] text-ink-muted">
              Aprovação ou rejeição exige perfil <span className="font-mono">DIRETORIA_APROVADOR</span> ou <span className="font-mono">SUPER_ADMIN</span> e gera hash SHA-256 imutável.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNewMocOpen((v) => !v)}
            data-testid="new-moc-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Registro
          </button>
        </div>

        {newMocOpen && (
          <form onSubmit={handleCreateMoc} className="rounded-md border border-line bg-canvas p-3 space-y-2.5">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <select
                value={mocType}
                onChange={(e) => setMocType(e.target.value as DeviationRecordType)}
                className="h-8 rounded border border-line-strong bg-surface px-2 text-xs font-medium"
              >
                <option value="CONCESSAO_TECNICA">Concessão Técnica (MOC)</option>
                <option value="RNC_INTERNA_FORNECEDOR">RNC Interna / Fornecedor</option>
                <option value="ADITIVO_PRAZO_VALOR">Aditivo de Prazo / Valor</option>
              </select>
              <input
                type="text"
                required
                placeholder="Título do desvio, RNC ou aditivo"
                value={mocTitle}
                onChange={(e) => setMocTitle(e.target.value)}
                className="md:col-span-2 h-8 rounded border border-line-strong bg-surface px-2.5 text-xs"
              />
              <select
                value={mocRisk}
                onChange={(e) => setMocRisk(e.target.value as RiskLevel)}
                className="h-8 rounded border border-line-strong bg-surface px-2 text-xs"
              >
                <option value="Crítico">Risco: Crítico</option>
                <option value="Alto">Risco: Alto</option>
                <option value="Médio">Risco: Médio</option>
                <option value="Baixo">Risco: Baixo</option>
              </select>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <input
                type="text"
                placeholder="Norma de referência"
                value={mocNormRef}
                onChange={(e) => setMocNormRef(e.target.value)}
                className="h-8 rounded border border-line-strong bg-surface px-2.5 text-xs font-mono"
              />
              <input
                type="number"
                placeholder="Impacto prazo (dias)"
                value={mocImpactDays}
                onChange={(e) => setMocImpactDays(e.target.value)}
                className="h-8 rounded border border-line-strong bg-surface px-2.5 text-xs font-mono"
              />
              <input
                type="number"
                step="0.01"
                placeholder={`Impacto valor (${project.currency || 'BRL'})`}
                value={mocImpactValue}
                onChange={(e) => setMocImpactValue(e.target.value)}
                className="h-8 rounded border border-line-strong bg-surface px-2.5 text-xs font-mono"
              />
              <input
                type="text"
                placeholder="ID Diff / Revisão (opcional)"
                value={mocLinkedDiffId}
                onChange={(e) => setMocLinkedDiffId(e.target.value)}
                className="h-8 rounded border border-line-strong bg-surface px-2.5 text-xs font-mono"
              />
            </div>
            <textarea
              rows={2}
              required
              placeholder="Justificativa técnica e análise de impacto"
              value={mocJustification}
              onChange={(e) => setMocJustification(e.target.value)}
              className="w-full rounded border border-line-strong bg-surface p-2 text-xs"
            />
            <input
              type="text"
              placeholder="Plano de mitigação proposto"
              value={mocMitigation}
              onChange={(e) => setMocMitigation(e.target.value)}
              className="h-8 w-full rounded border border-line-strong bg-surface px-2.5 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewMocOpen(false)} className="text-xs text-ink-muted px-2">
                Cancelar
              </button>
              <button type="submit" className="h-8 rounded bg-accent px-3 text-xs font-medium text-white">
                Salvar Registro
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-line rounded-md border border-line">
          {mocs.map((m) => {
            const finalized = ['Aprovado', 'Aprovado com Condições', 'Rejeitado', 'Encerrado'].includes(m.status);
            return (
              <div key={m.id} className="p-3.5 text-xs space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-ink">{m.code}</span>
                      <span className="rounded border border-line bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                        {RECORD_TYPE_LABELS[m.recordType] || m.recordType}
                      </span>
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${RISK_STYLE[m.riskLevel]}`}>
                        {m.riskLevel}
                      </span>
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${MOC_STATUS_STYLE[m.status]}`}>
                        {m.status}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-semibold text-ink">{m.title}</div>
                    <div className="mt-0.5 font-mono text-[10px] text-ink-muted">
                      Ref.: {m.normRef} · Solicitante: {m.requestedBy}
                      {m.impactDays > 0 ? ` · +${m.impactDays}d` : ''}
                      {m.impactValue > 0 ? ` · ${m.currency} ${m.impactValue.toLocaleString('pt-BR')}` : ''}
                      {m.requirementCode ? ` · Req.: ${m.requirementCode}` : ''}
                    </div>
                  </div>

                  {!finalized && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {m.status === 'Aberto' && (
                        <button
                          type="button"
                          onClick={() => handleTransition(m.id, 'Em Análise de Risco')}
                          className="h-7 rounded border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-medium text-accent hover:bg-blue-100"
                        >
                          Enviar p/ Análise
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setConditions('');
                          setSignModal({ moc: m, targetStatus: 'Aprovado' });
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        <ShieldCheck className="h-3 w-3" />
                        Aprovar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConditions('');
                          setSignModal({ moc: m, targetStatus: 'Rejeitado' });
                        }}
                        className="h-7 rounded border border-red-200 bg-red-50 px-2.5 text-[11px] font-semibold text-danger hover:bg-red-100"
                      >
                        Rejeitar
                      </button>
                    </div>
                  )}
                </div>

                <p className="text-ink-secondary leading-relaxed">{m.justification}</p>

                {m.signatureHash && (
                  <div className="flex items-center gap-2 rounded border border-emerald-200 bg-emerald-50/60 px-2.5 py-1.5 font-mono text-[10px] text-emerald-900">
                    <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-ok" />
                    <span>
                      Assinado por {m.approvedBy} em {m.approvedAt ? new Date(m.approvedAt).toLocaleString('pt-BR') : ''} · SHA-256:{' '}
                      {m.signatureHash.slice(0, 24)}…
                    </span>
                  </div>
                )}

                {finalized && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleSaveMocRecurring(m)}
                      className="inline-flex h-7 items-center gap-1 rounded border border-purple-200 bg-purple-50 px-2.5 text-[10px] font-medium text-purple-800 hover:bg-purple-100"
                    >
                      <BookMarked className="h-3 w-3" />
                      Salvar como Questão Recorrente
                    </button>
                  </div>
                )}

                {!canApprove && !finalized && (
                  <div className="flex items-center gap-1 text-[10px] text-ink-muted">
                    <AlertTriangle className="h-3 w-3" />
                    Seu perfil atual ({ROLE_LABELS[currentUser?.role || 'CDOC'] || currentUser?.role}) não possui permissão para assinar aprovações.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* E-Signature Modal */}
      {signModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setSignModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-lg border border-line bg-surface p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">
                Assinatura Eletrônica — {signModal.targetStatus}
              </h2>
              <button type="button" onClick={() => setSignModal(null)} className="text-ink-muted">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-ink-secondary">
              {signModal.moc.code}: {signModal.moc.title}. Esta ação gera hash SHA-256 vinculado ao seu usuário ({currentUser?.name} / {currentUser?.role}).
            </p>
            <textarea
              rows={2}
              value={conditions}
              onChange={(e) => setConditions(e.target.value)}
              placeholder="Condições, parecer ou observações de aprovação/rejeição (opcional)"
              className="w-full rounded border border-line-strong bg-canvas p-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSignModal(null)} className="h-8 rounded border border-line px-3 text-xs">
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleTransition(signModal.moc.id, signModal.targetStatus, conditions)}
                className="h-8 rounded bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
              >
                Assinar e Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

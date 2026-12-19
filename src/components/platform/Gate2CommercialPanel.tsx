import { useEffect, useState } from 'react';
import { AlertTriangle, FileCheck2, Lock, Save } from 'lucide-react';
import type { AuthUser, CommercialBaseline } from '../../types/platform';
import { platformApi } from '../../utils/platformApi';

interface Gate2CommercialPanelProps {
  projectId: string;
  currentUser: AuthUser | null;
  onBaselineFrozen?: () => void;
}

export function Gate2CommercialPanel({ projectId, currentUser, onBaselineFrozen }: Gate2CommercialPanelProps) {
  const [baselines, setBaselines] = useState<CommercialBaseline[]>([]);
  const [offeredValue, setOfferedValue] = useState('0');
  const [currency, setCurrency] = useState('BRL');
  const [negotiatedDeadline, setNegotiatedDeadline] = useState('');
  const [deadlineDays, setDeadlineDays] = useState('60');
  const [promisedScope, setPromisedScope] = useState('');
  const [technicalSummary, setTechnicalSummary] = useState('');
  const [qualifications, setQualifications] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const canFreeze = currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'DIRETORIA_APROVADOR';

  const loadBaselines = async () => {
    try {
      const list = await platformApi.listCommercialBaselines(projectId);
      setBaselines(list);
      const latest = list[0];
      if (latest) {
        setOfferedValue(String(latest.offeredValue || 0));
        setCurrency(latest.currency || 'BRL');
        setNegotiatedDeadline(latest.negotiatedDeadline || '');
        setDeadlineDays(String(latest.contractedDeadlineDays || 0));
        setPromisedScope(latest.promisedScope || '');
        setTechnicalSummary(latest.technicalScopeSummary || '');
        setQualifications((latest.proposalQualifications || []).join('\n'));
      }
    } catch {
      setBaselines([]);
    }
  };

  useEffect(() => {
    loadBaselines();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const handleSaveGate2 = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await platformApi.saveGate2Assessment(projectId, {
        offeredValue: Number(offeredValue) || 0,
        currency,
        negotiatedDeadline,
        contractedDeadlineDays: Number(deadlineDays) || 0,
        promisedScope,
        technicalScopeSummary: technicalSummary,
        proposalQualifications: qualifications,
      });
      await loadBaselines();
      setFeedback({
        kind: 'ok',
        text: `Gate 2 registrado com ${res.hiddenCosts.length} alerta(s) de custo oculto e ${res.scheduleConflicts.length} conflito(s) de prazo.`,
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Erro ao salvar conferência Gate 2.' });
    } finally {
      setBusy(false);
    }
  };

  const handleFreezeGate3 = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await platformApi.freezeGate3Baseline(projectId, {
        offeredValue: Number(offeredValue) || 0,
        currency,
        negotiatedDeadline,
        contractedDeadlineDays: Number(deadlineDays) || 0,
        promisedScope,
        technicalScopeSummary: technicalSummary,
      });
      await loadBaselines();
      onBaselineFrozen?.();
      setFeedback({
        kind: 'ok',
        text: `${res.versionLabel} congelada e assinada por ${res.signedBy} (SHA-256: ${res.snapshotHash.slice(0, 16)}…).`,
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Apenas Diretoria/Super Admin podem congelar a Baseline Rev. 0.' });
    } finally {
      setBusy(false);
    }
  };

  const latestFrozen = baselines.find((b) => b.isFrozen);

  return (
    <div className="space-y-4">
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

      {latestFrozen && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-ok shrink-0" />
            <div>
              <span className="font-semibold">{latestFrozen.versionLabel}</span> · Congelada por{' '}
              <span className="font-medium">{latestFrozen.signedBy}</span> ({latestFrozen.signedRole}) em{' '}
              {latestFrozen.signedAt ? new Date(latestFrozen.signedAt).toLocaleString('pt-BR') : ''}
            </div>
          </div>
          <span className="font-mono text-[10px]">SHA-256: {latestFrozen.snapshotHash?.slice(0, 20)}…</span>
        </div>
      )}

      <form onSubmit={handleSaveGate2} className="rounded-lg border border-line bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">Gate 2 · Conferência Comercial x Técnica</h2>
            <p className="text-xs text-ink-muted">
              Cruze valor ofertado, prazo negociado e escopo prometido por Vendas contra as especificações técnicas recebidas.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
          <div>
            <label className="block text-[11px] font-medium text-ink-secondary mb-1">Valor Ofertado</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={offeredValue}
              onChange={(e) => setOfferedValue(e.target.value)}
              className="h-9 w-full rounded border border-line-strong bg-canvas px-2.5 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-ink-secondary mb-1">Moeda</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="h-9 w-full rounded border border-line-strong bg-canvas px-2 text-xs"
            >
              <option value="BRL">BRL</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-ink-secondary mb-1">Prazo Negociado (data)</label>
            <input
              type="date"
              value={negotiatedDeadline}
              onChange={(e) => setNegotiatedDeadline(e.target.value)}
              className="h-9 w-full rounded border border-line-strong bg-canvas px-2.5 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-ink-secondary mb-1">Prazo (dias corridos)</label>
            <input
              type="number"
              min={0}
              value={deadlineDays}
              onChange={(e) => setDeadlineDays(e.target.value)}
              className="h-9 w-full rounded border border-line-strong bg-canvas px-2.5 text-xs font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-ink-secondary mb-1">
              Escopo Prometido por Vendas (Comercial)
            </label>
            <textarea
              rows={4}
              value={promisedScope}
              onChange={(e) => setPromisedScope(e.target.value)}
              placeholder="Descreva materiais, quantidades, ensaios e prazos considerados na proposta comercial…"
              className="w-full rounded border border-line-strong bg-canvas p-2.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-ink-secondary mb-1">
              Resumo das Especificações Recebidas (Técnico)
            </label>
            <textarea
              rows={4}
              value={technicalSummary}
              onChange={(e) => setTechnicalSummary(e.target.value)}
              placeholder="Ex.: NACE MR0175, liga Inconel/clad, EN 10204 3.2, radiografia, pintura NORSOK M-501…"
              className="w-full rounded border border-line-strong bg-canvas p-2.5 text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-ink-secondary mb-1">
            Ressalvas e Dúvidas para Proposta (uma por linha)
          </label>
          <textarea
            rows={2}
            value={qualifications}
            onChange={(e) => setQualifications(e.target.value)}
            placeholder="Ex.: Confirmar se ensaio de impacto Charpy a -46°C está incluso no escopo."
            className="w-full rounded border border-line-strong bg-canvas p-2.5 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-9 items-center gap-1.5 rounded border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink hover:bg-canvas disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            Analisar e Salvar Gate 2
          </button>
          <button
            type="button"
            disabled={busy || !canFreeze}
            onClick={handleFreezeGate3}
            title={!canFreeze ? 'Requer perfil DIRETORIA_APROVADOR ou SUPER_ADMIN' : undefined}
            className="inline-flex h-9 items-center gap-1.5 rounded bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-accent disabled:opacity-45"
          >
            <Lock className="h-3.5 w-3.5" />
            Gate 3 · Congelar Baseline Rev. 0
          </button>
        </div>
      </form>

      {/* Histórico */}
      <div className="space-y-2.5">
        {baselines.map((b) => (
          <div key={b.id} className="rounded-lg border border-line bg-surface p-4 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                  Gate {b.gateNumber}
                </span>
                <span className="font-semibold text-ink">{b.versionLabel}</span>
                {b.isFrozen && (
                  <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700">
                    CONGELADA
                  </span>
                )}
              </div>
              <span className="font-mono text-[11px] text-ink-secondary">
                {b.currency} {b.offeredValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} · {b.contractedDeadlineDays}d
              </span>
            </div>

            {b.hiddenCosts.length > 0 && (
              <div className="rounded border border-amber-200 bg-amber-50/70 p-2.5 space-y-1">
                <div className="flex items-center gap-1 font-semibold text-amber-900 text-[11px]">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Alertas de Custo Oculto
                </div>
                {b.hiddenCosts.map((item, i) => (
                  <div key={i} className="text-[11px] text-amber-900">• {item}</div>
                ))}
              </div>
            )}

            {b.scheduleConflicts.length > 0 && (
              <div className="rounded border border-red-200 bg-red-50/70 p-2.5 space-y-1">
                <div className="font-semibold text-danger text-[11px]">Conflitos de Prazo Detectados</div>
                {b.scheduleConflicts.map((item, i) => (
                  <div key={i} className="text-[11px] text-red-900">• {item}</div>
                ))}
              </div>
            )}

            {b.proposalQualifications.length > 0 && (
              <div className="text-[11px] text-ink-secondary">
                <span className="font-semibold text-ink">Ressalvas:</span> {b.proposalQualifications.join(' | ')}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

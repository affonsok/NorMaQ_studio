import { ArrowRight, Check, Clock, Copy } from 'lucide-react';
import { useState } from 'react';
import type { AuditCase, OwnerRole } from '../types/audit';
import {
  collectActionItems,
  formatDateBR,
  formatNumberBR,
  gerarMensagemIndividual,
  getCaseMetrics,
  getDaysUntilDeadline,
  getPortfolioSummary,
} from '../utils/auditMetrics';
import { DealStatusIndicator, RecordKindText, SeverityText } from './StatusText';

interface OverviewViewProps {
  cases: AuditCase[];
  onOpenCase: (caseId: string, findingId?: string) => void;
  onFilterQueueByOwner: (owner: OwnerRole) => void;
  onViewAllCases: () => void;
  onViewAllQueue: () => void;
  onOpenMaterials: () => void;
}

const OWNERS_ORDER: OwnerRole[] = [
  'Custos / Contratos',
  'Gestor de Projeto',
  'Qualidade',
  'Soldagem',
  'Pintura',
  'Doc Control',
  'Cliente',
  'Fabricação',
];

export function OverviewView({
  cases,
  onOpenCase,
  onFilterQueueByOwner,
  onViewAllCases,
  onViewAllQueue,
  onOpenMaterials,
}: OverviewViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const summary = getPortfolioSummary(cases);
  const priorityItems = collectActionItems(cases, { state: 'pendentes' }).slice(0, 5);
  const totalForShare = Math.max(1, summary.totalOpenActions);

  const handleCopy = async (caseId: string, findingId: string) => {
    const auditCase = cases.find((c) => c.id === caseId);
    const finding = auditCase?.findings.find((f) => f.id === findingId);
    if (!auditCase || !finding) return;
    const msg = gerarMensagemIndividual(auditCase, finding);
    try {
      await navigator.clipboard.writeText(msg);
    } catch {
      // Clipboard fallback ignored in restricted frames.
    }
    setCopiedId(findingId);
    window.setTimeout(() => setCopiedId((prev) => (prev === findingId ? null : prev)), 2000);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#0F172A]">
            Painel de gestão de materiais e revisões
          </h1>
          <p className="mt-1.5 text-sm text-[#64748B] leading-relaxed">
            Controle de P.O., revisões de TDP, lista mestre NM, normas aplicáveis (API, ASME, DNV, NACE, Petrobras) e prazo crítico de 3 dias para contestação.
          </p>
        </div>
        <button
          type="button"
          onClick={onViewAllQueue}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Abrir TQs, RNCs e adicionais
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Horizontal KPI Strip */}
      <section
        aria-label="Indicadores de conformidade técnica"
        className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E2E6EC] rounded-lg"
      >
        <div className="p-5 sm:p-6 border-r border-b lg:border-b-0 border-[#E2E6EC]">
          <p className="text-xs font-medium text-[#64748B]">P.O.s / TDPs ativos</p>
          <p className="mt-2 font-mono text-2xl sm:text-[28px] font-semibold text-[#0F172A] tabular-nums">
            {summary.totalCases}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">
            {summary.nonConformCases}{' '}
            {summary.nonConformCases === 1 ? 'divergente' : 'divergentes'} ·{' '}
            {summary.conformCases} {summary.conformCases === 1 ? 'liberado' : 'liberados'}
          </p>
        </div>

        <div className="p-5 sm:p-6 border-b lg:border-b-0 lg:border-r border-[#E2E6EC]">
          <p className="text-xs font-medium text-[#64748B]">Prazo de 3 dias</p>
          <p className="mt-2 font-mono text-2xl sm:text-[28px] font-semibold text-[#B91C1C] tabular-nums">
            {summary.urgentDeadlinesCount}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">
            {summary.urgentDeadlinesCount === 1
              ? 'entrega crítica (aceite tácito)'
              : 'entregas críticas (aceite tácito)'}
          </p>
        </div>

        <div className="p-5 sm:p-6 border-r border-[#E2E6EC]">
          <p className="text-xs font-medium text-[#64748B]">Adicionais / TQs / RNCs</p>
          <p className="mt-2 font-mono text-2xl sm:text-[28px] font-semibold text-[#0F172A] tabular-nums">
            {summary.totalOpenActions}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">
            {summary.totalScopeAdditionals} adicionais · {summary.totalMissingDocs} faltantes
          </p>
        </div>

        <div className="p-5 sm:p-6">
          <button
            type="button"
            onClick={onOpenMaterials}
            className="text-left w-full group cursor-pointer"
          >
            <p className="text-xs font-medium text-[#64748B] group-hover:text-[#1D4ED8] transition-colors">
              Peso BOM (NM)
            </p>
            <p className="mt-2 font-mono text-xl sm:text-[26px] font-semibold text-[#0F172A] tabular-nums">
              {formatNumberBR(summary.totalBomWeightKg, 1)} kg
            </p>
            <p className="mt-1.5 text-xs text-[#64748B]">
              {summary.totalImportedMaterials}{' '}
              {summary.totalImportedMaterials === 1 ? 'item importado' : 'itens importados'} em alerta
            </p>
          </button>
        </div>
      </section>

      {/* Priority Queue & Sector Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.65fr_1fr] gap-6 items-stretch">
        <section className="bg-white border border-[#E2E6EC] rounded-lg flex flex-col">
          <div className="px-5 py-4 border-b border-[#E2E6EC] flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                Alterações críticas e pendências
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Mudanças de material, norma, pintura, tolerância ROV e documentos ausentes
              </p>
            </div>
            <button
              type="button"
              onClick={onViewAllQueue}
              className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Ver todas
            </button>
          </div>

          {priorityItems.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-medium text-[#0F172A]">
                Nenhuma pendência técnica aberta
              </p>
              <p className="text-xs text-[#64748B] mt-1">
                Todas as TQs, RNCs e adicionais foram tratados pela equipe.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#E2E6EC] flex-1">
              {priorityItems.map((item) => {
                const f = item.finding;
                return (
                  <li
                    key={f.id}
                    className="px-5 py-4 hover:bg-[#F8FAFC] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <RecordKindText kind={f.recordKind} code={f.recordCode} />
                        <span className="text-[#CBD2DC]" aria-hidden="true">·</span>
                        <SeverityText severity={f.severity} />
                        <span className="text-[#CBD2DC]" aria-hidden="true">·</span>
                        <span className="font-mono text-xs text-[#64748B] tabular-nums">
                          {f.pnRef}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenCase(item.caseId, f.id)}
                        className="mt-1.5 text-left text-sm font-medium text-[#0F172A] hover:text-[#1D4ED8] transition-colors cursor-pointer"
                      >
                        {f.title}
                      </button>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B]">
                        <span className="font-mono tabular-nums">{item.poCode}</span>
                        <span>{f.owner}</span>
                        {f.leadTimeImpact && (
                          <span className="text-[#92400E]">{f.leadTimeImpact}</span>
                        )}
                        <span className="whitespace-nowrap font-mono tabular-nums">
                          Prazo {formatDateBR(f.dueDate)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(item.caseId, f.id)}
                        aria-label={`Copiar notificação ${f.recordCode}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#CBD2DC] rounded-md hover:bg-white hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {copiedId === f.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            Copiar aviso
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenCase(item.caseId, f.id)}
                        className="px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EEF2FF] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Comparar
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="bg-white border border-[#E2E6EC] rounded-lg flex flex-col">
          <div className="px-5 py-4 border-b border-[#E2E6EC]">
            <h2 className="text-base font-semibold text-[#0F172A]">
              Pendências por setor
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Matriz de comunicação interna e externa — clique para filtrar
            </p>
          </div>
          <div className="p-5 flex-1 flex flex-col justify-between gap-4">
            <ul className="space-y-3.5">
              {OWNERS_ORDER.map((owner) => {
                const count = summary.byOwner[owner];
                const sharePct =
                  summary.totalOpenActions === 0 ? 0 : Math.round((count / totalForShare) * 100);
                return (
                  <li key={owner}>
                    <button
                      type="button"
                      onClick={() => onFilterQueueByOwner(owner)}
                      className="w-full text-left group cursor-pointer"
                    >
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="font-medium text-[#334155] group-hover:text-[#1D4ED8] transition-colors">
                          {owner}
                        </span>
                        <span className="font-mono text-xs text-[#0F172A] tabular-nums">
                          {count} {count === 1 ? 'item' : 'itens'} · {sharePct}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-[#F1F3F6] rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-200 ${
                            count === 0 ? 'bg-[#CBD2DC]' : 'bg-[#1D4ED8] group-hover:bg-[#1E40AF]'
                          }`}
                          style={{ width: `${sharePct}%` }}
                        />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-[#64748B] pt-3 border-t border-[#E2E6EC] leading-relaxed">
              Cada revisão gera automaticamente o e-mail de notificação e atualiza as planilhas de TDP e materiais.
            </p>
          </div>
        </section>
      </div>

      {/* Active P.O. / TDP Table */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E6EC] flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-[#0F172A]">
            Projetos e TDPs em acompanhamento
          </h2>
          <button
            type="button"
            onClick={onViewAllCases}
            className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ver todos ({cases.length})
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse min-w-[920px]">
            <thead>
              <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left text-xs font-medium text-[#64748B]">
                <th className="py-3 px-5 min-w-[260px]">P.O. / Projeto</th>
                <th className="py-3 px-4 min-w-[160px]">Revisão TDP</th>
                <th className="py-3 px-4 min-w-[160px]">Cliente</th>
                <th className="py-3 px-4 whitespace-nowrap">Janela 3 dias</th>
                <th className="py-3 px-4 whitespace-nowrap">Situação</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Peso BOM</th>
                <th className="py-3 px-5 text-right whitespace-nowrap">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6EC]">
              {cases.map((c) => {
                const m = getCaseMetrics(c);
                const daysLeft = getDaysUntilDeadline(c.reviewDeadline);
                return (
                  <tr key={c.id} className="hover:bg-[#F8FAFC] transition-colors">
                    <td className="py-3.5 px-5">
                      <p className="font-medium text-[#0F172A]">{c.title}</p>
                      <p className="font-mono text-xs text-[#64748B] mt-0.5 tabular-nums">
                        {c.poCode} · {c.costCenter}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#334155]">
                      <p className="font-mono font-medium text-[#0F172A]">{c.tdpCode}</p>
                      <p className="text-[#64748B] mt-0.5">
                        {c.previousRevLabel} → {c.currentRevLabel}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-[#334155]">
                      <p>{c.clientName}</p>
                      <p className="text-xs text-[#64748B]">{c.endClient}</p>
                    </td>
                    <td className="py-3.5 px-4">
                      {m.openActionItems === 0 ? (
                        <span className="text-xs text-[#64748B]">Encerrada</span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${
                            daysLeft <= 1 ? 'text-[#B91C1C]' : 'text-[#B45309]'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          {daysLeft <= 0
                            ? 'Vence hoje'
                            : daysLeft === 1
                              ? '1 dia restante'
                              : `${daysLeft} dias restantes`}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <DealStatusIndicator status={m.status} />
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                      {formatNumberBR(m.totalBomWeightKg, 1)} kg
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenCase(c.id)}
                        className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap cursor-pointer"
                      >
                        Analisar revisão
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

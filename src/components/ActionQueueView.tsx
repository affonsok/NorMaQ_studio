import { Check, CheckCircle2, Copy, RotateCcw, Search } from 'lucide-react';
import { useState } from 'react';
import type { AuditCase, OwnerRole, RecordKind, Severity } from '../types/audit';
import {
  collectActionItems,
  formatDateBR,
  gerarMensagemIndividual,
} from '../utils/auditMetrics';
import { CategoryText, RecordKindText, SeverityText } from './StatusText';

interface ActionQueueViewProps {
  cases: AuditCase[];
  initialOwnerFilter?: OwnerRole | 'todos';
  onOpenCase: (caseId: string, findingId: string) => void;
  onToggleResolved: (caseId: string, findingId: string) => void;
}

const OWNERS: Array<OwnerRole | 'todos'> = [
  'todos',
  'Custos / Contratos',
  'Gestor de Projeto',
  'Qualidade',
  'Soldagem',
  'Pintura',
  'Fabricação',
  'Doc Control',
  'Cliente',
];

const KINDS: Array<RecordKind | 'todos'> = ['todos', 'Adicional', 'TQ', 'RNC', 'Alerta'];

const SEVERITIES: Array<{ id: Severity | 'todas'; label: string }> = [
  { id: 'todas', label: 'Todas severidades' },
  { id: 'critica', label: 'Crítica' },
  { id: 'alta', label: 'Alta' },
  { id: 'media', label: 'Média' },
  { id: 'baixa', label: 'Baixa' },
];

export function ActionQueueView({
  cases,
  initialOwnerFilter = 'todos',
  onOpenCase,
  onToggleResolved,
}: ActionQueueViewProps) {
  const [stateFilter, setStateFilter] = useState<'pendentes' | 'resolvidos' | 'todos'>('pendentes');
  const [ownerFilter, setOwnerFilter] = useState<OwnerRole | 'todos'>(initialOwnerFilter);
  const [kindFilter, setKindFilter] = useState<RecordKind | 'todos'>('todos');
  const [severityFilter, setSeverityFilter] = useState<Severity | 'todas'>('todas');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const items = collectActionItems(cases, {
    owner: ownerFilter,
    kind: kindFilter,
    severity: severityFilter,
    state: stateFilter,
    query,
  });

  const handleCopy = async (caseId: string, findingId: string) => {
    const auditCase = cases.find((c) => c.id === caseId);
    const finding = auditCase?.findings.find((f) => f.id === findingId);
    if (!auditCase || !finding) return;
    const text = gerarMensagemIndividual(auditCase, finding);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard fallback ignored cleanly.
    }
    setCopiedId(findingId);
    window.setTimeout(() => setCopiedId((prev) => (prev === findingId ? null : prev)), 2000);
  };

  return (
    <div className="space-y-6">
      <div className="max-w-2xl">
        <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#0F172A]">
          TQ, RNC & Adicionais de escopo
        </h1>
        <p className="mt-1.5 text-sm text-[#64748B]">
          Registro centralizado de dúvidas técnicas (TQ), não conformidades (RNC), trocas de material e adicionais de escopo para cobrança antes da fabricação.
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-[#EAECEF] rounded-md">
            {(
              [
                { id: 'pendentes', label: 'Abertas' },
                { id: 'resolvidos', label: 'Encerradas' },
                { id: 'todos', label: 'Todas' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStateFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                  stateFilter === tab.id ? 'bg-white text-[#0F172A]' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filtrar por tipo de registro"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as RecordKind | 'todos')}
            className="px-3 py-2 text-xs font-medium bg-white border border-[#CBD2DC] rounded-md text-[#0F172A]"
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k === 'todos' ? 'Todos tipos (TQ/RNC/Add)' : k}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por setor responsável"
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value as OwnerRole | 'todos')}
            className="px-3 py-2 text-xs font-medium bg-white border border-[#CBD2DC] rounded-md text-[#0F172A]"
          >
            {OWNERS.map((o) => (
              <option key={o} value={o}>
                {o === 'todos' ? 'Todos setores' : o}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por severidade"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as Severity | 'todas')}
            className="px-3 py-2 text-xs font-medium bg-white border border-[#CBD2DC] rounded-md text-[#0F172A]"
          >
            {SEVERITIES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <div className="relative w-full xl:w-64">
          <Search
            className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar código, PN ou P.O."
            aria-label="Buscar registros TQ, RNC e adicionais"
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#0F172A]"
          />
        </div>
      </div>

      {/* List */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
        {items.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <p className="text-sm font-medium text-[#0F172A]">
              Nenhum registro encontrado para os filtros aplicados
            </p>
            <button
              type="button"
              onClick={() => {
                setOwnerFilter('todos');
                setKindFilter('todos');
                setSeverityFilter('todas');
                setStateFilter('pendentes');
                setQuery('');
              }}
              className="mt-4 px-3.5 py-2 text-xs font-medium text-[#1D4ED8] border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] cursor-pointer"
            >
              Limpar filtros
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-[#E2E6EC]">
            {items.map((item) => {
              const f = item.finding;
              return (
                <li
                  key={f.id}
                  className={`p-5 transition-colors hover:bg-[#F8FAFC] ${
                    f.resolved ? 'opacity-75' : ''
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <RecordKindText kind={f.recordKind} code={f.recordCode} />
                        <span className="text-[#CBD2DC]" aria-hidden="true">·</span>
                        <CategoryText category={f.category} />
                        <span className="text-[#CBD2DC]" aria-hidden="true">·</span>
                        <SeverityText severity={f.severity} />
                        <span className="text-[#CBD2DC]" aria-hidden="true">·</span>
                        <span className="font-mono text-xs text-[#64748B]">
                          {item.poCode} / {f.pnRef}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenCase(item.caseId, f.id)}
                        className={`mt-1.5 text-left text-sm font-semibold hover:text-[#1D4ED8] transition-colors cursor-pointer ${
                          f.resolved ? 'line-through text-[#64748B]' : 'text-[#0F172A]'
                        }`}
                      >
                        {f.title}
                      </button>

                      <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
                        Setor: <strong className="font-medium text-[#0F172A]">{f.owner}</strong>
                        {f.costImpactEstimate ? ` · Custo est.: ${f.costImpactEstimate}` : ''}
                        {f.leadTimeImpact ? ` · Prazo: ${f.leadTimeImpact}` : ''}
                        {' · '}Limite: <span className="font-mono tabular-nums">{formatDateBR(f.dueDate)}</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(item.caseId, f.id)}
                        aria-label={`Copiar aviso ${f.recordCode}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-white border border-[#CBD2DC] rounded-md hover:bg-[#F1F3F6] whitespace-nowrap cursor-pointer"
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
                        className="px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EEF2FF] rounded-md whitespace-nowrap cursor-pointer"
                      >
                        Ver revisão
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleResolved(item.caseId, f.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                          f.resolved
                            ? 'text-[#334155] border border-[#CBD2DC] bg-white hover:bg-[#F1F3F6]'
                            : 'text-white bg-[#1D4ED8] hover:bg-[#1E40AF]'
                        }`}
                      >
                        {f.resolved ? (
                          <>
                            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                            Reabrir
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Encerrar
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

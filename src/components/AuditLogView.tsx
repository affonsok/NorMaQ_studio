import { Download, History, RotateCcw, Search } from 'lucide-react';
import { useState } from 'react';
import type { AuditLogCategory, AuditLogEntry } from '../types/audit';
import { buildCsvContent } from '../utils/auditMetrics';
import { filterAuditLog, getLogCategoryLabel } from '../utils/settingsDiff';

interface AuditLogViewProps {
  entries: AuditLogEntry[];
  onRestoreSnapshot: (entryId: string) => void;
}

const CATEGORY_OPTIONS: Array<{ id: AuditLogCategory | 'todos'; label: string }> = [
  { id: 'todos', label: 'Todas categorias' },
  { id: 'configuracao', label: 'Configuração' },
  { id: 'importacao', label: 'Importação Excel/Word' },
  { id: 'projeto', label: 'Projeto / Prazos / Valores' },
  { id: 'material', label: 'Material / BOM' },
  { id: 'tdp', label: 'TDP' },
  { id: 'pendencia', label: 'TQ / RNC / Adicionais' },
  { id: 'pasta_quente', label: 'Pasta quente' },
  { id: 'documento', label: 'Documento' },
  { id: 'rollback', label: 'Rollback' },
];

export function AuditLogView({ entries, onRestoreSnapshot }: AuditLogViewProps) {
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<AuditLogCategory | 'todos'>('todos');
  const [actorFilter, setActorFilter] = useState<string>('todos');
  const [onlyReversible, setOnlyReversible] = useState(false);
  const [confirmEntryId, setConfirmEntryId] = useState<string | null>(null);

  const actors = Array.from(new Set(entries.map((e) => e.actor))).sort((a, b) =>
    a.localeCompare(b, 'pt-BR')
  );
  const filtered = filterAuditLog(entries, {
    query,
    category: categoryFilter,
    actor: actorFilter,
    onlyReversible,
  });

  const handleExportCsv = () => {
    const rows = filtered.map((e) => [
      e.timestamp,
      e.actor,
      getLogCategoryLabel(e.category),
      e.poCode,
      e.action,
      e.detail,
      (e.changes || []).map((c) => `${c.field}: ${c.before} -> ${c.after}`).join(' | '),
      e.canRestore ? 'Sim' : 'Não',
    ]);
    const csv = buildCsvContent(
      ['Data/Hora', 'Autor', 'Categoria', 'P.O.', 'Ação', 'Detalhes', 'Alterações (Antes -> Depois)', 'Rollback'],
      rows
    );
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `confronto_auditoria_log_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const confirmEntry = confirmEntryId ? entries.find((e) => e.id === confirmEntryId) : null;

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#0F172A]">
            Auditoria & log de alterações
          </h1>
          <p className="mt-1.5 text-sm text-[#64748B]">
            Histórico completo do que foi alterado, valor anterior e novo, autor e data/hora exata. Cada ação reversível guarda um backup lógico com rollback seguro.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD2DC] hover:bg-[#F8FAFC] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          Exportar log (CSV)
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={categoryFilter}
            aria-label="Filtrar por categoria"
            onChange={(e) => setCategoryFilter(e.target.value as AuditLogCategory | 'todos')}
            className="px-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#334155]"
          >
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>{opt.label}</option>
            ))}
          </select>

          <select
            value={actorFilter}
            aria-label="Filtrar por autor"
            onChange={(e) => setActorFilter(e.target.value)}
            className="px-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#334155]"
          >
            <option value="todos">Todos os autores</option>
            {actors.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>

          <label className="inline-flex items-center gap-2 px-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#334155] cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={onlyReversible}
              onChange={(e) => setOnlyReversible(e.target.checked)}
              className="rounded border-[#CBD2DC]"
            />
            Somente com rollback
          </label>
        </div>

        <div className="relative w-full lg:w-72">
          <Search
            className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar P.O., autor ou campo"
            aria-label="Buscar no log de auditoria"
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
          />
        </div>
      </div>

      {/* Inline Rollback Confirmation Banner */}
      {confirmEntry && (
        <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-[#92400E] leading-relaxed">
            Confirmar rollback para o estado imediatamente anterior a <strong>{confirmEntry.action}</strong> ({confirmEntry.timestamp} · {confirmEntry.actor})? O estado atual também será salvo no log para reversão futura.
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmEntryId(null)}
              className="px-3 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                onRestoreSnapshot(confirmEntry.id);
                setConfirmEntryId(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Confirmar rollback
            </button>
          </div>
        </div>
      )}

      {/* Log Table */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-12 px-6 text-center text-sm text-[#64748B]">
            Nenhuma alteração encontrada para os filtros selecionados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[920px]">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                  <th className="py-3 px-5">Data / Hora</th>
                  <th className="py-3 px-4">Autor</th>
                  <th className="py-3 px-4">Categoria / P.O.</th>
                  <th className="py-3 px-4">Ação & detalhes</th>
                  <th className="py-3 px-4">Alterações (Antes → Depois)</th>
                  <th className="py-3 px-5 text-right">Rollback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC]">
                {filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#F8FAFC] align-top">
                    <td className="py-3.5 px-5 font-mono tabular-nums text-[#475569] whitespace-nowrap">
                      {entry.timestamp}
                    </td>
                    <td className="py-3.5 px-4 font-medium text-[#0F172A] whitespace-nowrap">
                      {entry.actor}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <p className="text-[#475569] font-medium">
                        {getLogCategoryLabel(entry.category)}
                      </p>
                      <p className="font-mono text-[#1D4ED8] mt-0.5 tabular-nums">
                        {entry.poCode}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 max-w-[260px]">
                      <p className="font-semibold text-[#0F172A]">{entry.action}</p>
                      <p className="text-[#475569] mt-0.5 leading-relaxed">{entry.detail}</p>
                    </td>
                    <td className="py-3.5 px-4 max-w-[280px]">
                      {entry.changes && entry.changes.length > 0 ? (
                        <ul className="space-y-1">
                          {entry.changes.map((ch, idx) => (
                            <li key={`${ch.field}-${idx}`} className="leading-relaxed">
                              <span className="font-medium text-[#334155]">{ch.field}:</span>{' '}
                              <span className="font-mono text-[#94A3B8] line-through">
                                {ch.before}
                              </span>{' '}
                              <span className="text-[#64748B]">→</span>{' '}
                              <span className="font-mono text-[#0F172A] font-medium">
                                {ch.after}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-[#94A3B8]">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      {entry.canRestore && entry.snapshotJson ? (
                        <button
                          type="button"
                          onClick={() => setConfirmEntryId(entry.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] border border-[#CBD2DC] rounded-md hover:bg-[#EEF2FF] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          Rollback
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#94A3B8]">
                          <History className="w-3 h-3" aria-hidden="true" />
                          Registro
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { BookMarked, CheckCircle2, Plus, RefreshCw, Search } from 'lucide-react';
import type {
  AuthUser,
  RecurringCardStatus,
  RecurringCategory,
  RecurringKnowledgeCard,
} from '../../types/platform';
import { platformApi } from '../../utils/platformApi';

interface RecurringKnowledgeViewProps {
  currentUser: AuthUser;
}

const CATEGORIES: Array<{ id: RecurringCategory; label: string }> = [
  { id: 'COMERCIAL_PRAZO', label: 'Comercial / Prazo' },
  { id: 'ORCAMENTO_CUSTO', label: 'Orçamento / Custo' },
  { id: 'NORMA_TECNICA', label: 'Norma Técnica' },
  { id: 'SOLDAGEM_MATERIAIS', label: 'Soldagem / Materiais' },
  { id: 'PINTURA_END', label: 'Pintura / END' },
  { id: 'DATABOOK_QUALIDADE', label: 'Data Book / Qualidade' },
  { id: 'DESVIO_ACEITO', label: 'Desvio Aceito' },
];

const STATUS_CLS: Record<RecurringCardStatus, string> = {
  RASCUNHO: 'bg-amber-50 text-amber-800 border-amber-200',
  HOMOLOGADO: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  OBSOLETO: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function RecurringKnowledgeView({ currentUser }: RecurringKnowledgeViewProps) {
  const [cards, setCards] = useState<RecurringKnowledgeCard[]>([]);
  const [q, setQ] = useState('');
  const [catFilter, setCatFilter] = useState<RecurringCategory | ''>('');
  const [statusFilter, setStatusFilter] = useState<RecurringCardStatus | ''>('');
  const [loading, setLoading] = useState(false);

  const [newOpen, setNewOpen] = useState(false);
  const [titulo, setTitulo] = useState('');
  const [categoria, setCategoria] = useState<RecurringCategory>('NORMA_TECNICA');
  const [clienteRef, setClienteRef] = useState('');
  const [normas, setNormas] = useState('');
  const [gatilho, setGatilho] = useState('');
  const [parecer, setParecer] = useState('');
  const [impactoPrazo, setImpactoPrazo] = useState('');
  const [impactoCusto, setImpactoCusto] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const canHomologate = ['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'QUALIDADE_INSPECAO'].includes(currentUser.role);

  const loadCards = async () => {
    setLoading(true);
    try {
      const list = await platformApi.listRecurring({ q, categoria: catFilter, status: statusFilter });
      setCards(list);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Erro ao carregar memória técnica.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catFilter, statusFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await platformApi.createRecurring({
        titulo,
        categoria,
        clienteReferencia: clienteRef,
        normasRelacionadas: normas,
        perguntaOuClausulaGatilho: gatilho,
        parecerValidado: parecer,
        impactoTipicoPrazo: impactoPrazo,
        impactoTipicoCusto: impactoCusto,
        status: canHomologate ? 'HOMOLOGADO' : 'RASCUNHO',
        origemTipo: 'MANUAL',
      });
      setTitulo('');
      setClienteRef('');
      setNormas('');
      setGatilho('');
      setParecer('');
      setImpactoPrazo('');
      setImpactoCusto('');
      setNewOpen(false);
      await loadCards();
      setFeedback({ kind: 'ok', text: 'Questão recorrente registrada na Memória Técnica Global.' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Erro ao salvar questão.' });
    }
  };

  const handleChangeStatus = async (id: string, next: RecurringCardStatus) => {
    try {
      await platformApi.updateRecurringStatus(id, next);
      await loadCards();
      setFeedback({ kind: 'ok', text: `Status atualizado para ${next}.` });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Sem permissão para alterar status.' });
    }
  };

  const handleReuse = async (id: string) => {
    try {
      await platformApi.incrementRecurringReuse(id);
      await loadCards();
    } catch {
      // ignora
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-line pb-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">Base de Questões Recorrentes</h1>
          <p className="text-xs text-ink-muted">
            Memória técnica global (pgvector + tsvector). Cartões HOMOLOGADOS são consultados automaticamente em todas as auditorias.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setNewOpen((v) => !v)}
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
        >
          <Plus className="h-3.5 w-3.5" />
          Nova Questão Recorrente
        </button>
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

      {newOpen && (
        <form onSubmit={handleCreate} className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <input
              type="text"
              required
              placeholder="Título da questão recorrente"
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              className="md:col-span-2 h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs"
            />
            <select
              value={categoria}
              onChange={(e) => setCategoria(e.target.value as RecurringCategory)}
              className="h-9 rounded border border-line-strong bg-canvas px-2 text-xs"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <input
              type="text"
              placeholder="Cliente de referência (opcional)"
              value={clienteRef}
              onChange={(e) => setClienteRef(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs"
            />
            <input
              type="text"
              placeholder="Normas relacionadas (separadas por vírgula)"
              value={normas}
              onChange={(e) => setNormas(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs font-mono"
            />
          </div>
          <textarea
            rows={2}
            required
            placeholder="Cláusula ou pergunta gatilho (o que costuma gerar dúvida ou retrabalho)"
            value={gatilho}
            onChange={(e) => setGatilho(e.target.value)}
            className="w-full rounded border border-line-strong bg-canvas p-2.5 text-xs"
          />
          <textarea
            rows={2}
            required
            placeholder="Parecer técnico / comercial validado pela empresa"
            value={parecer}
            onChange={(e) => setParecer(e.target.value)}
            className="w-full rounded border border-line-strong bg-canvas p-2.5 text-xs"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <input
              type="text"
              placeholder="Impacto típico de prazo (ex.: +15 dias)"
              value={impactoPrazo}
              onChange={(e) => setImpactoPrazo(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs"
            />
            <input
              type="text"
              placeholder="Impacto típico de custo (ex.: +R$ 18.000)"
              value={impactoCusto}
              onChange={(e) => setImpactoCusto(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNewOpen(false)}
              className="h-8 rounded border border-line px-3 text-xs text-ink-secondary"
            >
              Cancelar
            </button>
            <button type="submit" className="h-8 rounded bg-accent px-4 text-xs font-medium text-white">
              {canHomologate ? 'Salvar e Homologar' : 'Salvar Rascunho'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadCards()}
            placeholder="Busca híbrida por tema, norma, cliente ou parecer…"
            className="h-9 w-full rounded border border-line-strong bg-canvas pl-8 pr-2.5 text-xs"
          />
        </div>
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value as RecurringCategory | '')}
          className="h-9 rounded border border-line-strong bg-canvas px-2 text-xs"
        >
          <option value="">Todas as categorias</option>
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as RecurringCardStatus | '')}
          className="h-9 rounded border border-line-strong bg-canvas px-2 text-xs"
        >
          <option value="">Todos os status</option>
          <option value="HOMOLOGADO">HOMOLOGADO</option>
          <option value="RASCUNHO">RASCUNHO</option>
          <option value="OBSOLETO">OBSOLETO</option>
        </select>
        <button
          type="button"
          onClick={loadCards}
          className="inline-flex h-9 items-center gap-1.5 rounded bg-slate-900 px-3 text-xs font-medium text-white hover:bg-accent"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Buscar
        </button>
      </div>

      {/* Cards */}
      <div className="space-y-3">
        {cards.length === 0 ? (
          <div className="rounded-lg border border-line bg-surface p-10 text-center text-xs text-ink-muted">
            <BookMarked className="mx-auto mb-2 h-6 w-6 opacity-40" />
            Nenhuma questão recorrente encontrada. Salve achados de auditoria ou desvios encerrados para alimentar a memória global.
          </div>
        ) : (
          cards.map((c) => (
            <div key={c.id} className="rounded-lg border border-line bg-surface p-4 text-xs space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${STATUS_CLS[c.status]}`}>
                      {c.status}
                    </span>
                    <span className="rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                      {CATEGORIES.find((x) => x.id === c.categoria)?.label || c.categoria}
                    </span>
                    <span className="font-mono text-[10px] text-accent font-semibold">
                      Reutilizado {c.vezesReutilizado}x
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-sm font-semibold text-ink">{c.titulo}</h2>
                  {c.clienteReferencia && (
                    <div className="text-[11px] text-ink-muted">Cliente ref.: {c.clienteReferencia}</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleReuse(c.id)}
                    className="h-7 rounded border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-medium text-accent hover:bg-blue-100"
                  >
                    + Registrar Reuso
                  </button>
                  {canHomologate && c.status !== 'HOMOLOGADO' && (
                    <button
                      type="button"
                      onClick={() => handleChangeStatus(c.id, 'HOMOLOGADO')}
                      className="inline-flex h-7 items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Homologar
                    </button>
                  )}
                  {canHomologate && c.status !== 'OBSOLETO' && (
                    <button
                      type="button"
                      onClick={() => handleChangeStatus(c.id, 'OBSOLETO')}
                      className="h-7 rounded border border-line bg-canvas px-2.5 text-[11px] text-ink-secondary hover:text-ink"
                    >
                      Obsoleto
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="rounded border border-line bg-canvas p-2.5">
                  <div className="text-[10px] font-mono uppercase text-ink-muted">Gatilho / Pergunta</div>
                  <p className="mt-1 text-ink-secondary leading-relaxed">{c.perguntaOuClausulaGatilho}</p>
                </div>
                <div className="rounded border border-emerald-200/70 bg-emerald-50/40 p-2.5">
                  <div className="text-[10px] font-mono uppercase text-emerald-800">Parecer Validado</div>
                  <p className="mt-1 text-ink leading-relaxed">{c.parecerValidado}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-ink-muted">
                <div className="flex flex-wrap gap-1.5">
                  {c.normasRelacionadas.map((n) => (
                    <span key={n} className="rounded bg-slate-100 px-1.5 py-0.5 text-ink-secondary">
                      {n}
                    </span>
                  ))}
                </div>
                <div>
                  {c.impactoTipicoPrazo && `Prazo: ${c.impactoTipicoPrazo}`}
                  {c.impactoTipicoPrazo && c.impactoTipicoCusto && ' · '}
                  {c.impactoTipicoCusto && `Custo: ${c.impactoTipicoCusto}`}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

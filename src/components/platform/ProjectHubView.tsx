import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Folder,
  FolderOpen,
  FolderPlus,
  GitCommitHorizontal,
  Search,
  Upload,
} from 'lucide-react';
import type {
  AuthUser,
  DeadlineStatus,
  KnowledgeFolder,
  NormDocument,
  PlatformView,
  ProjectFolderCode,
  ProjectFolderNode,
  ProjectSummary,
} from '../../types/platform';
import { fileToBase64, platformApi } from '../../utils/platformApi';

interface ProjectHubViewProps {
  mode: 'list' | 'folder';
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  currentUser: AuthUser;
  onOpenProject: (projectId: string) => void;
  onNavigateView: (view: PlatformView) => void;
  onProjectCreated: (projectId: string) => Promise<void>;
}

const DEADLINE_BADGE: Record<DeadlineStatus, { label: string; cls: string }> = {
  NO_PRAZO: { label: 'No Prazo', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  ATENCAO: { label: 'Atenção', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  ATRASADO: { label: 'Atrasado', cls: 'bg-red-50 text-danger border-red-200' },
  EM_REVISAO: { label: 'Em Revisão', cls: 'bg-blue-50 text-accent border-blue-200' },
};

const FOLDER_DEST_LABELS: Record<ProjectFolderCode, { label: string; view: PlatformView }> = {
  '01_Comercial_e_Vendas': { label: 'Ir p/ Gate 2 Comercial', view: 'auditoria' },
  '02_Especificacoes_e_Revisoes': { label: 'Ir p/ Diff & Revisões', view: 'biblioteca' },
  '03_Engenharia_e_BOM': { label: 'Ir p/ Requisitos & BOM', view: 'requisitos' },
  '04_Suprimentos_e_Subfornecedores': { label: 'Ir p/ Suprimentos / Matriz', view: 'requisitos' },
  '05_Qualidade_PIT_e_Inspecao': { label: 'Ir p/ Qualidade / Matriz', view: 'requisitos' },
  '06_Desvios_RNC_e_Aditivos': { label: 'Ir p/ Desvios, RNC e Aditivos', view: 'moc' },
  '07_DataBook_e_Entrega': { label: 'Ir p/ Data Book / Gates', view: 'moc' },
};

export function ProjectHubView({
  mode,
  projects,
  activeProject,
  currentUser,
  onOpenProject,
  onNavigateView,
  onProjectCreated,
}: ProjectHubViewProps) {
  const [search, setSearch] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [clientName, setClientName] = useState('');
  const [salesOwner, setSalesOwner] = useState(currentUser.name);
  const [commercialValue, setCommercialValue] = useState('');
  const [currency, setCurrency] = useState('BRL');
  const [contractedDeadline, setContractedDeadline] = useState('');
  const [contractYears, setContractYears] = useState('1');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Folder view state
  const [folders, setFolders] = useState<ProjectFolderNode[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<ProjectFolderCode | null>(null);
  const [folderDocs, setFolderDocs] = useState<NormDocument[]>([]);
  const [knowledgeFolders, setKnowledgeFolders] = useState<KnowledgeFolder[]>([]);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadRev, setUploadRev] = useState('Rev. 0');
  const [uploadBusy, setUploadBusy] = useState(false);

  const canCreate = [
    'SUPER_ADMIN',
    'DIRETORIA_APROVADOR',
    'COMERCIAL_VENDAS',
    'ORCAMENTACAO_PROPOSTAS',
    'ENGENHARIA_PROJETO',
  ].includes(currentUser.role);

  useEffect(() => {
    if (mode !== 'folder' || !activeProject) return;
    platformApi
      .getProjectFolders(activeProject.id)
      .then((list) => {
        setFolders(list);
        setSelectedFolder((prev) => prev || list[0]?.folderCode || null);
      })
      .catch(() => setFolders([]));
    platformApi.listFolders().then(setKnowledgeFolders).catch(() => {});
  }, [mode, activeProject]);

  useEffect(() => {
    if (mode !== 'folder' || !activeProject || !selectedFolder) {
      setFolderDocs([]);
      return;
    }
    platformApi
      .listDocuments(null, false, activeProject.id, selectedFolder)
      .then(setFolderDocs)
      .catch(() => setFolderDocs([]));
  }, [mode, activeProject, selectedFolder]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.clientName.toLowerCase().includes(q) ||
        p.salesOwner.toLowerCase().includes(q)
    );
  }, [projects, search]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const created = await platformApi.createProject({
        code,
        name,
        clientName: clientName || undefined,
        salesOwner: salesOwner || undefined,
        commercialValue: Number(commercialValue) || 0,
        currency,
        contractedDeadline: contractedDeadline || undefined,
        contractDurationYears: Number(contractYears) || 1,
      });
      setCode('');
      setName('');
      setClientName('');
      setCommercialValue('');
      setContractedDeadline('');
      setNewOpen(false);
      await onProjectCreated(created.id);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Erro ao criar pasta de projeto.' });
    } finally {
      setBusy(false);
    }
  };

  const handleFolderUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !selectedFolder || !uploadFile) return;
    const targetKnowledgeFolder = knowledgeFolders[0]?.id;
    if (!targetKnowledgeFolder) {
      setFeedback({
        kind: 'err',
        text: 'Cadastre ao menos uma pasta base em Fontes & Conectores antes de indexar documentos.',
      });
      return;
    }
    setUploadBusy(true);
    setFeedback(null);
    try {
      const b64 = await fileToBase64(uploadFile);
      await platformApi.uploadDocument({
        folderId: targetKnowledgeFolder,
        projectId: activeProject.id,
        projectFolderCode: selectedFolder,
        title: uploadFile.name,
        version: uploadRev,
        validity: 'Vigente',
        fileName: uploadFile.name,
        mimeType: uploadFile.type || 'application/octet-stream',
        contentBase64: b64,
      });
      setUploadFile(null);
      const [refreshedFolders, refreshedDocs] = await Promise.all([
        platformApi.getProjectFolders(activeProject.id),
        platformApi.listDocuments(null, false, activeProject.id, selectedFolder),
      ]);
      setFolders(refreshedFolders);
      setFolderDocs(refreshedDocs);
      setFeedback({ kind: 'ok', text: `Documento enviado para ${selectedFolder} no Object Storage S3.` });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Falha no upload.' });
    } finally {
      setUploadBusy(false);
    }
  };

  if (mode === 'folder' && activeProject) {
    const badge = DEADLINE_BADGE[activeProject.statusPrazo] || DEADLINE_BADGE.NO_PRAZO;
    const activeNode = folders.find((f) => f.folderCode === selectedFolder);
    const dest = selectedFolder ? FOLDER_DEST_LABELS[selectedFolder] : null;

    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-line pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
                {activeProject.code}
              </span>
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                {badge.label}
              </span>
              <span className="font-mono text-[11px] text-ink-muted">
                Gate {activeProject.currentStage} / 7 · {activeProject.revisionsCount} revisão(ões)
              </span>
            </div>
            <h1 className="mt-1 text-lg font-semibold tracking-tight text-ink">{activeProject.name}</h1>
            <p className="text-xs text-ink-muted font-mono">
              Cliente: {activeProject.clientName || '—'} · Vendedor: {activeProject.salesOwner || '—'} · Prefixo S3:{' '}
              {activeProject.folderPrefixS3}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigateView('auditoria')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
            >
              Auditoria / Gate 2
            </button>
            <button
              type="button"
              onClick={() => onNavigateView('moc')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-xs font-medium text-ink hover:bg-canvas"
            >
              Stage-Gates & Data Book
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* 7 subpastas */}
          <section className="lg:col-span-5 rounded-lg border border-line bg-surface overflow-hidden">
            <div className="border-b border-line bg-surface-muted px-3.5 py-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">Estrutura Padrão (7 Subpastas)</span>
              <span className="font-mono text-[10px] text-ink-muted">PostgreSQL + S3</span>
            </div>
            <div className="divide-y divide-line">
              {folders.map((f) => {
                const isSelected = selectedFolder === f.folderCode;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSelectedFolder(f.folderCode)}
                    className={`flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors ${
                      isSelected ? 'bg-blue-50/70 border-l-2 border-l-accent' : 'hover:bg-canvas'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isSelected ? (
                        <FolderOpen className="h-4 w-4 shrink-0 text-accent" />
                      ) : (
                        <Folder className="h-4 w-4 shrink-0 text-ink-muted" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink truncate">{f.displayName}</div>
                        <div className="font-mono text-[10px] text-ink-muted truncate">{f.s3Prefix}</div>
                      </div>
                    </div>
                    <span className="shrink-0 rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary tabular-nums">
                      {f.docCount} arq.
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Conteúdo da subpasta selecionada */}
          <section className="lg:col-span-7 rounded-lg border border-line bg-surface overflow-hidden flex flex-col">
            <div className="border-b border-line bg-surface-muted px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-ink truncate">
                  {activeNode?.displayName || 'Selecione uma subpasta'}
                </div>
                <div className="font-mono text-[10px] text-ink-muted truncate">{activeNode?.s3Prefix || ''}</div>
              </div>
              {dest && (
                <button
                  type="button"
                  onClick={() => onNavigateView(dest.view)}
                  className="inline-flex h-7 items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-medium text-accent hover:bg-blue-100"
                >
                  {dest.label}
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
            </div>

            <form onSubmit={handleFolderUpload} className="border-b border-line bg-canvas p-3 flex flex-wrap items-center gap-2">
              <input
                type="file"
                accept=".pdf,.docx,.xlsx,.txt,.md,.csv"
                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                className="text-[11px] file:mr-2 file:rounded file:border-0 file:bg-slate-900 file:px-2.5 file:py-1 file:text-[11px] file:text-white"
              />
              <input
                type="text"
                value={uploadRev}
                onChange={(e) => setUploadRev(e.target.value)}
                placeholder="Rev. 0"
                className="h-8 w-24 rounded border border-line-strong bg-surface px-2 text-xs font-mono"
              />
              <button
                type="submit"
                disabled={!uploadFile || uploadBusy}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                {uploadBusy ? 'Enviando…' : 'Enviar p/ Subpasta'}
              </button>
            </form>

            <div className="divide-y divide-line flex-1">
              {folderDocs.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-ink-muted">
                  Nenhum arquivo indexado nesta subpasta ainda. Envie um PDF, DOCX ou XLSX acima.
                </div>
              ) : (
                folderDocs.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-ink truncate">{d.title}</div>
                      <div className="font-mono text-[10px] text-ink-muted">
                        {d.code} · {d.version} · {d.clauseCount} cláusulas · {d.validity}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigateView(dest?.view || 'auditoria')}
                      className="shrink-0 rounded border border-line bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:text-ink"
                    >
                      Abrir no módulo
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    );
  }

  // mode === 'list': Escopo Global — lista leve "Pasta = Projeto"
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-line pb-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">Projetos (Pasta = Projeto)</h1>
          <p className="text-xs text-ink-muted">
            Catálogo leve de contratos ETO. Requisitos, documentos e grafos são carregados sob demanda ao abrir a pasta.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar código, cliente, vendedor…"
              className="h-9 w-56 rounded-md border border-line-strong bg-surface pl-8 pr-2.5 text-xs"
            />
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={() => setNewOpen((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Novo Projeto
            </button>
          )}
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

      {newOpen && (
        <form onSubmit={handleCreateProject} className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <div className="text-sm font-semibold text-ink">
            Criar Nova Pasta de Projeto (gera 7 subpastas no PostgreSQL e S3)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
            <input
              type="text"
              required
              placeholder="Código (ex.: ETO-2026-01)"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs font-mono uppercase"
            />
            <input
              type="text"
              required
              placeholder="Nome do contrato / equipamento"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="md:col-span-2 h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs"
            />
            <input
              type="text"
              placeholder="Cliente"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
            <input
              type="text"
              placeholder="Vendedor responsável"
              value={salesOwner}
              onChange={(e) => setSalesOwner(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs"
            />
            <input
              type="number"
              min={0}
              step="0.01"
              placeholder="Valor ofertado"
              value={commercialValue}
              onChange={(e) => setCommercialValue(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs font-mono"
            />
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2 text-xs"
            >
              <option value="BRL">BRL</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </select>
            <input
              type="date"
              value={contractedDeadline}
              onChange={(e) => setContractedDeadline(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2.5 text-xs font-mono"
            />
            <select
              value={contractYears}
              onChange={(e) => setContractYears(e.target.value)}
              className="h-9 rounded border border-line-strong bg-canvas px-2 text-xs"
            >
              {[1, 2, 3, 4, 5].map((y) => (
                <option key={y} value={String(y)}>
                  Ciclo: {y} ano(s)
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNewOpen(false)}
              className="h-8 rounded border border-line px-3 text-xs text-ink-secondary"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-8 rounded bg-accent px-4 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {busy ? 'Criando pasta…' : 'Criar e Abrir Pasta'}
            </button>
          </div>
        </form>
      )}

      {filteredProjects.length === 0 ? (
        <div className="rounded-lg border border-line bg-surface p-10 text-center text-xs text-ink-muted">
          Nenhuma pasta de projeto encontrada. Clique em “Novo Projeto” para iniciar um contrato ETO.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filteredProjects.map((p) => {
            const badge = DEADLINE_BADGE[p.statusPrazo] || DEADLINE_BADGE.NO_PRAZO;
            return (
              <div
                key={p.id}
                className="flex flex-col justify-between rounded-lg border border-line bg-surface p-4 hover:border-accent/60 transition-colors"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Folder className="h-4 w-4 shrink-0 text-accent" />
                      <span className="font-mono text-xs font-bold text-ink truncate">{p.code}</span>
                    </div>
                    <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <h2 className="mt-2 text-sm font-semibold text-ink leading-snug line-clamp-2">{p.name}</h2>
                  <div className="mt-2 space-y-1 text-[11px] text-ink-secondary">
                    <div>
                      <span className="text-ink-muted">Cliente:</span> {p.clientName || '—'}
                    </div>
                    <div>
                      <span className="text-ink-muted">Vendedor:</span> {p.salesOwner || '—'}
                    </div>
                  </div>
                </div>

                <div className="mt-4 border-t border-line pt-3 flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2.5 font-mono text-[10px] text-ink-muted">
                    <span>Gate {p.currentStage}/7</span>
                    <span className="inline-flex items-center gap-1">
                      <GitCommitHorizontal className="h-3 w-3" />
                      {p.revisionsCount} rev.
                    </span>
                    {p.contractedDeadline && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {p.contractedDeadline}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenProject(p.id)}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded bg-slate-900 px-3 text-[11px] font-medium text-white hover:bg-accent transition-colors"
                  >
                    Abrir Pasta
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

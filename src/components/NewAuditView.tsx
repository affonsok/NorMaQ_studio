import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  FileText,
  FolderInput,
  FolderOpen,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { type ChangeEvent, type FormEvent, useRef, useState } from 'react';
import { SAMPLE_UPLOAD_TEXT } from '../data/seedAudits';
import type {
  ApiAuditResponse,
  AuditCase,
  HotFolderProject,
  HotFolderStatusResponse,
} from '../types/audit';
import { validateNewAuditInput } from '../utils/auditMetrics';
import {
  buildAuditCaseFromAnalysis,
  formatFileSize,
  getHotFolderProjectSyncState,
  getRoleLabel,
} from '../utils/hotFolderParser';

export type NewAuditTab = 'hot_folder' | 'normas' | 'manual';

interface NewAuditViewProps {
  cases: AuditCase[];
  initialTab?: NewAuditTab;
  hotFolderStatus: HotFolderStatusResponse | null;
  analyzingFolder: string | null;
  hotFolderError: string | null;
  onRefreshHotFolder: () => void;
  onUploadFolder: (files: FileList, overrideFolderName?: string) => Promise<void>;
  onUploadStructuredFolder: (
    folderName: string,
    negFiles: File[],
    valFiles: File[]
  ) => Promise<void>;
  onUploadNorms: (files: FileList) => Promise<void>;
  onDeleteNorm: (fileName: string) => Promise<void>;
  onDeleteFolder: (folderName: string) => Promise<void>;
  onAnalyzeFolder: (project: HotFolderProject) => Promise<void>;
  onAuditCreated: (newCase: AuditCase) => void;
}

interface UploadedDocItem {
  id: string;
  name: string;
  category: string;
  text: string;
  mimeType?: string;
  dataBase64?: string;
}

function readFileAsDoc(file: File, category: string): Promise<UploadedDocItem> {
  return new Promise((resolve, reject) => {
    const isBinaryDoc = file.type === 'application/pdf' || file.type.startsWith('image/');
    const isDwg = file.name.toLowerCase().endsWith('.dwg');
    if (isDwg) {
      resolve({
        id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        category: 'Desenho Técnico (DWG)',
        text: `[Arquivo CAD/DWG anexado: ${file.name} (${Math.round(file.size / 1024)} KB). Extração geométrica DWG registrada para revisão complementar.]`,
      });
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Não foi possível ler ${file.name}.`));
    reader.onload = () => {
      if (isBinaryDoc && typeof reader.result === 'string') {
        const base64 = reader.result.split(',')[1] || '';
        resolve({
          id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          category,
          text: '',
          mimeType: file.type,
          dataBase64: base64,
        });
      } else {
        resolve({
          id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          category,
          text: typeof reader.result === 'string' ? reader.result : '',
          mimeType: file.type || 'text/plain',
        });
      }
    };
    if (isBinaryDoc) reader.readAsDataURL(file);
    else reader.readAsText(file);
  });
}

export function NewAuditView({
  cases,
  initialTab = 'hot_folder',
  hotFolderStatus,
  analyzingFolder,
  hotFolderError,
  onRefreshHotFolder,
  onUploadFolder,
  onUploadStructuredFolder,
  onUploadNorms,
  onDeleteNorm,
  onDeleteFolder,
  onAnalyzeFolder,
  onAuditCreated,
}: NewAuditViewProps) {
  const [activeTab, setActiveTab] = useState<NewAuditTab>(initialTab);
  const [folderUploadBusy, setFolderUploadBusy] = useState(false);
  const [folderUploadSuccess, setFolderUploadSuccess] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  // Criação guiada de pasta por categoria
  const [newFolderName, setNewFolderName] = useState('');
  const [negCategoryFiles, setNegCategoryFiles] = useState<File[]>([]);
  const [valCategoryFiles, setValCategoryFiles] = useState<File[]>([]);
  const [structBusy, setStructBusy] = useState(false);

  // Normas
  const [normUploadBusy, setNormUploadBusy] = useState(false);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const normsInputRef = useRef<HTMLInputElement>(null);

  // Envio manual (fallback)
  const [poCode, setPoCode] = useState('');
  const [costCenter, setCostCenter] = useState('');
  const [tdpCode, setTdpCode] = useState('');
  const [title, setTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [endClient, setEndClient] = useState('Petrobras');
  const [normsText, setNormsText] = useState('ASME VIII, API 6A, NACE MR0175, AWS D1.1');
  const [baseText, setBaseText] = useState('');
  const [newRevText, setNewRevText] = useState('');
  const [baseFiles, setBaseFiles] = useState<UploadedDocItem[]>([]);
  const [newRevFiles, setNewRevFiles] = useState<UploadedDocItem[]>([]);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [apiError, setApiError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const detectedProjects = hotFolderStatus?.projects || [];
  const normsFiles = hotFolderStatus?.normsFiles || [];

  const handleFolderPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    setLocalError(null);
    setFolderUploadSuccess(null);
    setFolderUploadBusy(true);
    try {
      await onUploadFolder(files);
      setFolderUploadSuccess('Pasta enviada e detectada automaticamente em Projetos & TDP.');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Erro ao enviar pasta.');
    } finally {
      setFolderUploadBusy(false);
      event.target.value = '';
    }
  };

  const handleCreateStructuredFolder = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setFolderUploadSuccess(null);
    if (!newFolderName.trim()) {
      setLocalError('Informe um nome para a pasta do projeto (ex.: PO-4500220100_Skid_Bombeio).');
      return;
    }
    if (negCategoryFiles.length === 0 && valCategoryFiles.length === 0) {
      setLocalError('Anexe ao menos um arquivo em Negociação / Venda ou Validação do Pedido.');
      return;
    }
    setStructBusy(true);
    try {
      await onUploadStructuredFolder(newFolderName.trim(), negCategoryFiles, valCategoryFiles);
      setFolderUploadSuccess(
        `Pasta "${newFolderName.trim()}" criada na pasta quente com suas categorias internas.`
      );
      setNewFolderName('');
      setNegCategoryFiles([]);
      setValCategoryFiles([]);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Erro ao criar pasta.');
    } finally {
      setStructBusy(false);
    }
  };

  const handleNormsPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    setLocalError(null);
    setNormUploadBusy(true);
    try {
      await onUploadNorms(files);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Erro ao enviar norma.');
    } finally {
      setNormUploadBusy(false);
      event.target.value = '';
    }
  };

  const handleManualFileChange = async (event: ChangeEvent<HTMLInputElement>, phase: 'base' | 'nova') => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    try {
      const category = phase === 'base' ? 'Negociação / Venda' : 'Validação do Pedido';
      const parsed = await Promise.all(Array.from(files).map((f) => readFileAsDoc(f, category)));
      if (phase === 'base') setBaseFiles((prev) => [...prev, ...parsed]);
      else setNewRevFiles((prev) => [...prev, ...parsed]);
      setValidationErrors([]);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Erro ao ler arquivo.');
    }
    event.target.value = '';
  };

  const handleLoadSample = () => {
    setPoCode(SAMPLE_UPLOAD_TEXT.poCode);
    setCostCenter(SAMPLE_UPLOAD_TEXT.costCenter);
    setTdpCode(SAMPLE_UPLOAD_TEXT.tdpCode);
    setTitle(SAMPLE_UPLOAD_TEXT.title);
    setClientName(SAMPLE_UPLOAD_TEXT.clientName);
    setEndClient(SAMPLE_UPLOAD_TEXT.endClient);
    setNormsText(SAMPLE_UPLOAD_TEXT.norms);
    setBaseText(SAMPLE_UPLOAD_TEXT.baseText);
    setNewRevText(SAMPLE_UPLOAD_TEXT.newRevText);
    setValidationErrors([]);
    setApiError(null);
  };

  const handleManualSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setApiError(null);

    const baseDocs = [
      ...(baseText.trim()
        ? [{ id: 'base-txt', name: 'Negociacao_Venda.txt', category: 'Negociação / Venda', text: baseText }]
        : []),
      ...baseFiles,
    ];
    const newRevDocs = [
      ...(newRevText.trim()
        ? [{ id: 'new-txt', name: 'Validacao_Pedido.txt', category: 'Validação do Pedido', text: newRevText }]
        : []),
      ...newRevFiles,
    ];

    const errors = validateNewAuditInput({
      poCode,
      title,
      clientName,
      baseDocs,
      newRevDocs,
    });

    if (errors.length > 0) {
      setValidationErrors(errors);
      return;
    }

    setValidationErrors([]);
    setSubmitting(true);

    try {
      const norms = normsText
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);

      const response = await fetch('/api/audit/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          poCode: poCode.trim(),
          costCenter: costCenter.trim(),
          tdpCode: tdpCode.trim() || `TDP-${poCode.trim().slice(-4)}`,
          title: title.trim(),
          clientName: clientName.trim(),
          endClient: endClient.trim(),
          norms,
          baseDocs,
          newRevDocs,
        }),
      });

      const payload = (await response.json()) as ApiAuditResponse & { error?: string };
      if (!response.ok) {
        setApiError(payload.error || 'Não foi possível concluir a análise técnica.');
        return;
      }

      const newCase = buildAuditCaseFromAnalysis({
        poCode,
        costCenter,
        tdpCode,
        title,
        clientName,
        endClient,
        norms,
        baseDocs: baseDocs.map((d) => ({
          name: d.name,
          category: d.category,
          excerpt: d.text ? d.text.slice(0, 220) : 'Arquivo anexado.',
          pages: Math.max(1, Math.ceil((d.text.length || 1200) / 2200)),
        })),
        newRevDocs: newRevDocs.map((d) => ({
          name: d.name,
          category: d.category,
          excerpt: d.text ? d.text.slice(0, 220) : 'Arquivo anexado.',
          pages: Math.max(1, Math.ceil((d.text.length || 1200) / 2200)),
        })),
        payload,
      });

      onAuditCreated(newCase);
    } catch (err) {
      setApiError(
        err instanceof Error
          ? `Falha ao conectar com o servidor de análise: ${err.message}`
          : 'Erro de conexão ao enviar documentos.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#0F172A]">
          Pasta quente & nova análise
        </h1>
        <p className="mt-1.5 text-sm text-[#64748B]">
          Adicione pastas de projeto inteiras com subpastas por categoria; o sistema detecta automaticamente em <span className="font-medium text-[#0F172A]">Projetos & TDP</span> e consulta as regras e normas em <span className="font-mono text-xs text-[#334155]">hotfolder/consulta_normas/</span>.
        </p>
      </div>

      {/* Mode Tabs */}
      <div
        role="tablist"
        aria-label="Modo de entrada de dados"
        className="flex items-center gap-6 border-b border-[#E2E6EC] overflow-x-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'hot_folder'}
          onClick={() => setActiveTab('hot_folder')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'hot_folder'
              ? 'border-[#1D4ED8] text-[#1D4ED8]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          Pasta quente ({detectedProjects.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'normas'}
          onClick={() => setActiveTab('normas')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'normas'
              ? 'border-[#1D4ED8] text-[#1D4ED8]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          Pasta de consulta — Normas ({normsFiles.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'manual'}
          onClick={() => setActiveTab('manual')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'manual'
              ? 'border-[#1D4ED8] text-[#1D4ED8]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          Envio manual
        </button>
      </div>

      {(localError || hotFolderError) && (
        <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-4 text-sm text-[#991B1B] flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-xs leading-relaxed">{localError || hotFolderError}</p>
        </div>
      )}

      {folderUploadSuccess && (
        <div className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg p-4 text-xs text-[#166534] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{folderUploadSuccess}</span>
        </div>
      )}

      {/* TAB 1: HOT FOLDER */}
      {activeTab === 'hot_folder' && (
        <div className="space-y-6">
          <section className="bg-white border border-[#E2E6EC] rounded-lg p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-[#0F172A] flex items-center gap-2">
                  <FolderInput className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
                  Enviar pasta completa do computador
                </h2>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  Selecione uma pasta do projeto contendo suas subpastas (ex.: <span className="font-mono">01_Negociacao_Venda/</span>, <span className="font-mono">02_Validacao_Pedido/</span>, <span className="font-mono">03_Apoio/</span>). Todas as categorias internas são preservadas em <span className="font-mono">{hotFolderStatus?.projectsPath || 'hotfolder/projetos'}</span>.
                </p>
              </div>
              <div className="shrink-0">
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  webkitdirectory=""
                  onChange={handleFolderPick}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={folderUploadBusy}
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {folderUploadBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <FolderOpen className="w-4 h-4" aria-hidden="true" />
                  )}
                  Selecionar pasta do projeto
                </button>
              </div>
            </div>
          </section>

          <form
            onSubmit={handleCreateStructuredFolder}
            className="bg-white border border-[#E2E6EC] rounded-lg p-6 space-y-4"
          >
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Ou montar pasta por categoria (Negociação × Validação)
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Cria a pasta automaticamente na pasta quente com as subpastas padronizadas para análise imediata.
              </p>
            </div>
            <div>
              <label htmlFor="hotfolder-name" className="block text-xs font-medium text-[#334155] mb-1">
                Nome da pasta do projeto *
              </label>
              <input
                id="hotfolder-name"
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Ex.: PO-4500220100_Skid_Bombeio_Rev01"
                className="w-full max-w-md px-3 py-2 text-sm font-mono bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 bg-[#F8FAFC] border border-[#E2E6EC] rounded-md space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#0F172A]">
                    01_Negociacao_Venda
                  </span>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#334155] bg-white border border-[#CBD2DC] rounded-md hover:bg-[#F1F3F6] cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Anexar
                    <input
                      type="file"
                      multiple
                      onChange={(e) => {
                        if (e.target.files) {
                          setNegCategoryFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
                        }
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
                <p className="text-[11px] text-[#64748B]">
                  Proposta comercial, orçamento fechado, e-mails e especificações da venda.
                </p>
                {negCategoryFiles.length > 0 && (
                  <ul className="space-y-1 text-xs text-[#334155]">
                    {negCategoryFiles.map((f, i) => (
                      <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2">
                        <span className="truncate">{f.name}</span>
                        <button
                          type="button"
                          onClick={() => setNegCategoryFiles((prev) => prev.filter((_, idx) => idx !== i))}
                          className="text-[#64748B] hover:text-[#B91C1C] cursor-pointer"
                          aria-label={`Remover ${f.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="p-4 bg-[#F8FAFC] border border-[#E2E6EC] rounded-md space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#0F172A]">
                    02_Validacao_Pedido
                  </span>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#334155] bg-white border border-[#CBD2DC] rounded-md hover:bg-[#F1F3F6] cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Anexar
                    <input
                      type="file"
                      multiple
                      onChange={(e) => {
                        if (e.target.files) {
                          setValCategoryFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
                        }
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
                <p className="text-[11px] text-[#64748B]">
                  P.O., TDP, revisões, folhas de dados e listas enviadas na validação do pedido.
                </p>
                {valCategoryFiles.length > 0 && (
                  <ul className="space-y-1 text-xs text-[#334155]">
                    {valCategoryFiles.map((f, i) => (
                      <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2">
                        <span className="truncate">{f.name}</span>
                        <button
                          type="button"
                          onClick={() => setValCategoryFiles((prev) => prev.filter((_, idx) => idx !== i))}
                          className="text-[#64748B] hover:text-[#B91C1C] cursor-pointer"
                          aria-label={`Remover ${f.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={structBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD2DC] hover:bg-[#F8FAFC] rounded-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {structBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                Salvar na pasta quente
              </button>
            </div>
          </form>

          {/* Detected Folders List */}
          <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Pastas monitoradas ({detectedProjects.length})
              </h2>
              <button
                type="button"
                onClick={onRefreshHotFolder}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Verificar agora
              </button>
            </div>
            {detectedProjects.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#64748B]">
                Nenhuma pasta encontrada em hotfolder/projetos/.
              </div>
            ) : (
              <div className="divide-y divide-[#E2E6EC]">
                {detectedProjects.map((project) => {
                  const sync = getHotFolderProjectSyncState(project, cases);
                  const isBusy = analyzingFolder === project.folderName;
                  return (
                    <div key={project.folderName} className="px-5 py-4 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[#0F172A]">
                              {project.displayName}
                            </span>
                            <span className="font-mono text-xs text-[#64748B]">
                              {project.poCodeHint}
                            </span>
                            <span
                              className={`text-xs font-medium ${
                                sync.status === 'analisada'
                                  ? 'text-[#15803D]'
                                  : sync.status === 'atualizada'
                                    ? 'text-[#1D4ED8]'
                                    : 'text-[#B45309]'
                              }`}
                            >
                              ·{' '}
                              {sync.status === 'analisada'
                                ? 'Analisada'
                                : sync.status === 'atualizada'
                                  ? 'Atualizada'
                                  : 'Pendente'}
                            </span>
                          </div>
                          <p className="font-mono text-xs text-[#64748B] mt-0.5">
                            hotfolder/projetos/{project.folderName} · {project.totalFiles} arquivo(s)
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onAnalyzeFolder(project)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            {isBusy ? 'Analisando…' : 'Analisar com IA'}
                          </button>
                          <button
                            type="button"
                            aria-label={`Remover pasta ${project.folderName}`}
                            onClick={() => onDeleteFolder(project.folderName)}
                            className="p-1.5 text-[#64748B] hover:text-[#B91C1C] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                        {project.categories.map((cat) => (
                          <div
                            key={cat.name}
                            className="px-3 py-2 bg-[#F8FAFC] border border-[#E2E6EC] rounded-md"
                          >
                            <p className="text-xs font-medium text-[#0F172A]">
                              {cat.name}
                            </p>
                            <p className="text-[11px] text-[#64748B]">
                              {getRoleLabel(cat.role)} · {cat.files.length} arq.
                            </p>
                            <ul className="mt-1 space-y-0.5 text-[11px] font-mono text-[#475569]">
                              {cat.files.map((f) => (
                                <li key={f.relativePath} className="truncate">
                                  {f.name} ({formatFileSize(f.size)})
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: NORMS / CONSULTA */}
      {activeTab === 'normas' && (
        <div className="space-y-5">
          <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A] flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
                  Biblioteca de regras e normas de consulta
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5 font-mono">
                  {hotFolderStatus?.normsPath || 'hotfolder/consulta_normas'} — lida automaticamente em toda análise
                </p>
              </div>
              <div className="shrink-0">
                <input
                  ref={normsInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.txt,.md,.csv,.xml,image/*"
                  onChange={handleNormsPick}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={normUploadBusy}
                  onClick={() => normsInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {normUploadBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  Adicionar norma / regra
                </button>
              </div>
            </div>

            {normsFiles.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#64748B]">
                Nenhum arquivo na pasta de consulta. Adicione suas normas (API, ASME, DNV, NACE, Petrobras ou checklists internos).
              </div>
            ) : (
              <div className="divide-y divide-[#E2E6EC]">
                {normsFiles.map((file) => (
                  <div
                    key={file.relativePath}
                    className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#F8FAFC]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#0F172A] truncate">{file.name}</p>
                        <p className="text-xs text-[#64748B] font-mono tabular-nums">
                          {formatFileSize(file.size)} · {file.ext.toUpperCase().replace('.', '') || 'ARQ'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteNorm(file.name)}
                      aria-label={`Remover norma ${file.name}`}
                      className="p-1.5 text-[#64748B] hover:text-[#B91C1C] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: MANUAL FALLBACK */}
      {activeTab === 'manual' && (
        <div className="space-y-5">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleLoadSample}
              className="px-3.5 py-2 text-xs font-medium text-[#1D4ED8] bg-white border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Preencher exemplo Tequali
            </button>
          </div>

          {validationErrors.length > 0 && (
            <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-4 text-sm text-[#991B1B]">
              <p className="font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                Preencha os campos obrigatórios para iniciar a comparação:
              </p>
              <ul className="list-disc pl-6 mt-1.5 space-y-1 text-xs">
                {validationErrors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {apiError && (
            <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-4 text-sm text-[#991B1B] flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Não foi possível concluir a análise automática</p>
                <p className="text-xs mt-1 leading-relaxed">{apiError}</p>
              </div>
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="space-y-6" noValidate>
            <section className="bg-white border border-[#E2E6EC] rounded-lg p-5 sm:p-6 space-y-4">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                1. Identificação do projeto (P.O. / TDP / Normas)
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="po-code" className="block text-xs font-medium text-[#334155] mb-1">
                    P.O. (Purchase Order) *
                  </label>
                  <input
                    id="po-code"
                    type="text"
                    value={poCode}
                    onChange={(e) => setPoCode(e.target.value)}
                    placeholder="PO-4500209911"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#CBD2DC] rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="tdp-code" className="block text-xs font-medium text-[#334155] mb-1">
                    TDP / Revisão
                  </label>
                  <input
                    id="tdp-code"
                    type="text"
                    value={tdpCode}
                    onChange={(e) => setTdpCode(e.target.value)}
                    placeholder="TDP-TS-REV03"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#CBD2DC] rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="cost-center" className="block text-xs font-medium text-[#334155] mb-1">
                    Centro de custo
                  </label>
                  <input
                    id="cost-center"
                    type="text"
                    value={costCenter}
                    onChange={(e) => setCostCenter(e.target.value)}
                    placeholder="CC-2130"
                    className="w-full px-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md"
                  />
                </div>
                <div className="md:col-span-3">
                  <label htmlFor="audit-title" className="block text-xs font-medium text-[#334155] mb-1">
                    Equipamento / Projeto *
                  </label>
                  <input
                    id="audit-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ex.: Spools de Tubulação Inox — Módulo de Injeção"
                    className="w-full px-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="client-name" className="block text-xs font-medium text-[#334155] mb-1">
                    Cliente direto *
                  </label>
                  <input
                    id="client-name"
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Ex.: Baker Hughes"
                    className="w-full px-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="end-client" className="block text-xs font-medium text-[#334155] mb-1">
                    Cliente final
                  </label>
                  <input
                    id="end-client"
                    type="text"
                    value={endClient}
                    onChange={(e) => setEndClient(e.target.value)}
                    placeholder="Petrobras"
                    className="w-full px-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="norms-input" className="block text-xs font-medium text-[#334155] mb-1">
                    Normas complementares
                  </label>
                  <input
                    id="norms-input"
                    type="text"
                    value={normsText}
                    onChange={(e) => setNormsText(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md"
                  />
                </div>
              </div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#0F172A]">
                      2. Negociado na venda *
                    </h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Folha orçada, proposta comercial ou TDP base
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] cursor-pointer whitespace-nowrap shrink-0">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Anexar
                    <input
                      type="file"
                      multiple
                      accept=".pdf,.txt,.md,.csv,.xml,.dwg,image/*"
                      onChange={(e) => handleManualFileChange(e, 'base')}
                      className="sr-only"
                    />
                  </label>
                </div>
                {baseFiles.length > 0 && (
                  <ul className="space-y-1.5">
                    {baseFiles.map((f) => (
                      <li key={f.id} className="flex items-center justify-between gap-2 px-3 py-2 bg-[#F8FAFC] border border-[#E2E6EC] rounded-md text-xs">
                        <span className="flex items-center gap-2 min-w-0">
                          <FileText className="w-3.5 h-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
                          <span className="truncate">{f.name}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setBaseFiles((prev) => prev.filter((i) => i.id !== f.id))}
                          aria-label={`Remover ${f.name}`}
                          className="text-[#64748B] hover:text-[#B91C1C] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <textarea
                  rows={8}
                  value={baseText}
                  onChange={(e) => setBaseText(e.target.value)}
                  aria-label="Texto da negociação"
                  placeholder="Cole os dados da folha de orçamento, proposta comercial ou TDP anterior..."
                  className="w-full px-3 py-2.5 text-xs leading-relaxed font-mono bg-[#FAFBFD] border border-[#CBD2DC] rounded-md"
                />
              </section>

              <section className="bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#0F172A]">
                      3. Enviado na validação do pedido *
                    </h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      P.O., TDP recebida, VGS, ET ou desenhos DWG
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] cursor-pointer whitespace-nowrap shrink-0">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Anexar
                    <input
                      type="file"
                      multiple
                      accept=".pdf,.txt,.md,.csv,.xml,.dwg,image/*"
                      onChange={(e) => handleManualFileChange(e, 'nova')}
                      className="sr-only"
                    />
                  </label>
                </div>
                {newRevFiles.length > 0 && (
                  <ul className="space-y-1.5">
                    {newRevFiles.map((f) => (
                      <li key={f.id} className="flex items-center justify-between gap-2 px-3 py-2 bg-[#F8FAFC] border border-[#E2E6EC] rounded-md text-xs">
                        <span className="flex items-center gap-2 min-w-0">
                          <FileText className="w-3.5 h-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
                          <span className="truncate">{f.name}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setNewRevFiles((prev) => prev.filter((i) => i.id !== f.id))}
                          aria-label={`Remover ${f.name}`}
                          className="text-[#64748B] hover:text-[#B91C1C] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <textarea
                  rows={8}
                  value={newRevText}
                  onChange={(e) => setNewRevText(e.target.value)}
                  aria-label="Texto da validação do pedido"
                  placeholder="Cole o texto da validação do pedido ou anexe os arquivos acima..."
                  className="w-full px-3 py-2.5 text-xs leading-relaxed font-mono bg-[#FAFBFD] border border-[#CBD2DC] rounded-md"
                />
              </section>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
              <p className="text-xs text-[#64748B]">
                As normas de <span className="font-mono">hotfolder/consulta_normas/</span> serão incluídas automaticamente nesta análise.
              </p>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md whitespace-nowrap cursor-pointer"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {submitting ? 'Analisando com normas…' : 'Executar análise técnica'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  PlugZap,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ApiConnector,
  ApiConnectorType,
  DocValidityStatus,
  KnowledgeFolder,
  MonitoredSite,
  NormDocument,
  PrecedenceRule,
  SiteCrawlLog,
  StandardClause,
} from '../../types/platform';
import { fileToBase64, platformApi } from '../../utils/platformApi';

interface KnowledgeHubViewProps {
  onRefreshAlerts: () => void;
  onDocumentsChanged: () => void;
}

type HubTab = 'pastas' | 'sites' | 'apis' | 'precedencia';

const VALIDITY_STYLE: Record<DocValidityStatus, string> = {
  Vigente: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Em Revisão': 'bg-amber-50 text-amber-800 border-amber-200',
  Obsoleta: 'bg-slate-100 text-slate-600 border-slate-200',
};

const SOURCE_GROUPS = ['ANP', 'N_INTERNA', 'JIP33', 'API_ISO', 'FORNECEDOR'];

export function KnowledgeHubView({ onRefreshAlerts, onDocumentsChanged }: KnowledgeHubViewProps) {
  const [tab, setTab] = useState<HubTab>('pastas');
  const [folders, setFolders] = useState<KnowledgeFolder[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<NormDocument[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<NormDocument | null>(null);
  const [docClauses, setDocClauses] = useState<StandardClause[]>([]);

  const [sites, setSites] = useState<MonitoredSite[]>([]);
  const [siteLogs, setSiteLogs] = useState<Record<string, SiteCrawlLog[]>>({});
  const [connectors, setConnectors] = useState<ApiConnector[]>([]);
  const [precedence, setPrecedence] = useState<PrecedenceRule[]>([]);

  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Forms
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderGroup, setNewFolderGroup] = useState('API_ISO');

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadCode, setUploadCode] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadVersion, setUploadVersion] = useState('Rev. 0');
  const [uploadValidity, setUploadValidity] = useState<DocValidityStatus>('Vigente');

  const [siteName, setSiteName] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [siteGroup, setSiteGroup] = useState('ANP');

  const [connName, setConnName] = useState('');
  const [connType, setConnType] = useState<ApiConnectorType>('GENERIC_REST');
  const [connUrl, setConnUrl] = useState('');
  const [connAuthType, setConnAuthType] = useState<'none' | 'bearer' | 'api_key'>('none');
  const [connJsonPath, setConnJsonPath] = useState('items');
  const [connGroup, setConnGroup] = useState('API_ISO');
  const [connSecret, setConnSecret] = useState('');
  const [spTenantId, setSpTenantId] = useState('');
  const [spClientId, setSpClientId] = useState('');
  const [spClientSecret, setSpClientSecret] = useState('');
  const [spSiteId, setSpSiteId] = useState('');
  const [spFolderPath, setSpFolderPath] = useState('/Documentos');

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setFeedback({ kind, text });
    setTimeout(() => setFeedback((curr) => (curr?.text === text ? null : curr)), 4500);
  };

  const loadAll = async (keepFolder = true) => {
    const [fList, dList, sList, cList, pList] = await Promise.all([
      platformApi.listFolders(),
      platformApi.listDocuments(keepFolder ? selectedFolderId : null),
      platformApi.listSites(),
      platformApi.listConnectors(),
      platformApi.getPrecedence(),
    ]);
    setFolders(fList);
    setDocuments(dList);
    setSites(sList);
    setConnectors(cList);
    setPrecedence(pList);
    if (dList.length > 0 && (!selectedDoc || !dList.some((d) => d.id === selectedDoc.id))) {
      setSelectedDoc(dList[0]);
    }
  };

  useEffect(() => {
    loadAll(false).catch((err) => showToast('err', err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    platformApi
      .listDocuments(selectedFolderId)
      .then((d) => {
        setDocuments(d);
        if (d.length > 0) setSelectedDoc(d[0]);
        else setSelectedDoc(null);
      })
      .catch(() => {});
  }, [selectedFolderId]);

  useEffect(() => {
    if (!selectedDoc) {
      setDocClauses([]);
      return;
    }
    platformApi
      .getDocumentClauses(selectedDoc.id)
      .then(setDocClauses)
      .catch(() => setDocClauses([]));
  }, [selectedDoc]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await platformApi.createFolder({ name: newFolderName, sourceGroup: newFolderGroup });
      setNewFolderName('');
      setNewFolderOpen(false);
      await loadAll(false);
      showToast('ok', 'Pasta criada no Knowledge Hub.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro ao criar pasta.');
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    const folderId = selectedFolderId || folders[0]?.id;
    if (!folderId || !uploadFile) {
      showToast('err', 'Selecione uma pasta e um arquivo (PDF, DOCX, XLSX, TXT ou MD).');
      return;
    }
    setBusyMsg('Extraindo e segmentando cláusulas via IDP…');
    try {
      const b64 = await fileToBase64(uploadFile);
      const res = await platformApi.uploadDocument({
        folderId,
        code: uploadCode || undefined,
        title: uploadTitle || uploadFile.name,
        version: uploadVersion,
        validity: uploadValidity,
        fileName: uploadFile.name,
        mimeType: uploadFile.type || 'application/octet-stream',
        contentBase64: b64,
      });
      setUploadOpen(false);
      setUploadFile(null);
      setUploadCode('');
      setUploadTitle('');
      await loadAll(true);
      onDocumentsChanged();
      onRefreshAlerts();
      showToast(
        'ok',
        `${res.code} (${res.version}) indexado com ${res.clauseCount} cláusulas${
          res.suspectLinksMarked > 0 ? ` · ${res.suspectLinksMarked} Suspect Link(s)` : ''
        }.`
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Falha no upload.');
    } finally {
      setBusyMsg(null);
    }
  };

  const handleReprocess = async (docId: string) => {
    setBusyMsg('Reprocessando pipeline IDP…');
    try {
      const res = await platformApi.reprocessDocument(docId);
      const clauses = await platformApi.getDocumentClauses(docId);
      setDocClauses(clauses);
      await loadAll(true);
      showToast('ok', `Reprocessamento concluído (${res.clauseCount} cláusulas extraídas).`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro ao reprocessar.');
    } finally {
      setBusyMsg(null);
    }
  };

  const handleChangeValidity = async (docId: string, validity: DocValidityStatus) => {
    try {
      await platformApi.updateDocument(docId, { validity });
      await loadAll(true);
      showToast('ok', `Vigência alterada para "${validity}".`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro ao atualizar vigência.');
    }
  };

  const handleDeleteDoc = async (doc: NormDocument) => {
    try {
      await platformApi.deleteDocument(doc.id);
      await loadAll(true);
      onDocumentsChanged();
      showToast('ok', `${doc.code} removido.`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro ao remover documento.');
    }
  };

  const handleAddSite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await platformApi.createSite({ name: siteName, url: siteUrl, sourceGroup: siteGroup });
      setSiteName('');
      setSiteUrl('');
      await loadAll(true);
      showToast('ok', 'Site monitorado cadastrado.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'URL inválida ou bloqueada.');
    }
  };

  const handleCheckSite = async (siteId: string) => {
    setBusyMsg('Verificando alterações (SHA-256)…');
    try {
      const res = await platformApi.checkSite(siteId);
      const logs = await platformApi.getSiteLogs(siteId);
      setSiteLogs((prev) => ({ ...prev, [siteId]: logs }));
      await loadAll(true);
      onRefreshAlerts();
      showToast('ok', res.message);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Falha na verificação.');
    } finally {
      setBusyMsg(null);
    }
  };

  const handleLoadSiteLogs = async (siteId: string) => {
    const logs = await platformApi.getSiteLogs(siteId);
    setSiteLogs((prev) => ({ ...prev, [siteId]: logs }));
  };

  const handleAddConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await platformApi.createConnector({
        name: connName,
        connectorType: connType,
        baseUrl: connType === 'MICROSOFT_SHAREPOINT_GRAPH' ? 'https://graph.microsoft.com/v1.0' : connUrl,
        authType: connType === 'MICROSOFT_SHAREPOINT_GRAPH' ? 'bearer' : connAuthType,
        credentialSecret: connType === 'GENERIC_REST' && connSecret ? connSecret : undefined,
        tenantId: connType === 'MICROSOFT_SHAREPOINT_GRAPH' ? spTenantId : undefined,
        clientId: connType === 'MICROSOFT_SHAREPOINT_GRAPH' ? spClientId : undefined,
        clientSecret: connType === 'MICROSOFT_SHAREPOINT_GRAPH' ? spClientSecret : undefined,
        siteId: connType === 'MICROSOFT_SHAREPOINT_GRAPH' ? spSiteId : undefined,
        driveFolderPath: connType === 'MICROSOFT_SHAREPOINT_GRAPH' ? spFolderPath : undefined,
        jsonPathItems: connType === 'MICROSOFT_SHAREPOINT_GRAPH' ? 'value' : connJsonPath,
        sourceGroup: connGroup,
      });
      setConnName('');
      setConnUrl('');
      setConnSecret('');
      setSpTenantId('');
      setSpClientId('');
      setSpClientSecret('');
      setSpSiteId('');
      await loadAll(true);
      showToast(
        'ok',
        connType === 'MICROSOFT_SHAREPOINT_GRAPH'
          ? 'Conector Microsoft SharePoint Graph registrado.'
          : 'Conector REST cadastrado.'
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro ao cadastrar conector.');
    }
  };

  const handleTestConnector = async (id: string) => {
    setBusyMsg('Testando endpoint…');
    try {
      const res = await platformApi.testConnector(id);
      await loadAll(true);
      showToast('ok', `Teste OK (HTTP ${res.status}, ${res.itemCount} itens mapeados).`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Falha ao testar conector.');
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSyncConnector = async (id: string) => {
    setBusyMsg('Sincronizando e indexando normas da API…');
    try {
      const res = await platformApi.syncConnector(id);
      await loadAll(false);
      onDocumentsChanged();
      onRefreshAlerts();
      showToast('ok', `Sincronizado: ${res.totalRead} norma(s) lida(s), ${res.importedCount} nova(s)/atualizada(s).`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Falha na sincronização.');
    } finally {
      setBusyMsg(null);
    }
  };

  const handleMovePrecedence = async (idx: number, delta: number) => {
    const next = [...precedence];
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= next.length) return;
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    try {
      const updated = await platformApi.updatePrecedence(next);
      setPrecedence(updated);
      await loadAll(true);
      showToast('ok', 'Hierarquia de precedência normativa atualizada.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Sem permissão para alterar precedência.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Tabs */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-line pb-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">Central de Fontes & Knowledge Hub</h1>
          <p className="text-xs text-ink-muted">
            Pastas hierárquicas indexadas via IDP (PDF, DOCX, XLSX, TXT/MD), crawler regulatório e conectores de API.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap shrink-0 items-center gap-0.5 rounded-md border border-line bg-surface-muted p-0.5">
          {(
            [
              { id: 'pastas', label: 'Pastas', icon: Folder },
              { id: 'sites', label: 'Sites', icon: Globe },
              { id: 'apis', label: 'APIs', icon: PlugZap },
              { id: 'precedencia', label: 'Precedência', icon: ArrowUp },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                data-testid={`kh-tab-${t.id}`}
                className={`inline-flex whitespace-nowrap items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  tab === t.id ? 'bg-surface text-ink shadow-xs border border-line' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback Banner */}
      {(feedback || busyMsg) && (
        <div
          className={`flex items-center justify-between rounded-md border px-3 py-2 text-xs ${
            busyMsg
              ? 'border-blue-200 bg-blue-50 text-blue-800'
              : feedback?.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-danger'
          }`}
        >
          <span>{busyMsg || feedback?.text}</span>
        </div>
      )}

      {/* TAB: PASTAS */}
      {tab === 'pastas' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left: Folder tree */}
          <section className="xl:col-span-2 rounded-lg border border-line bg-surface overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
              <span className="text-xs font-semibold text-ink">Árvore de Pastas</span>
              <button
                type="button"
                onClick={() => setNewFolderOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-1 text-[11px] font-medium text-ink-secondary hover:text-ink"
              >
                <FolderPlus className="h-3 w-3" />
                Nova
              </button>
            </div>

            {newFolderOpen && (
              <form onSubmit={handleCreateFolder} className="border-b border-line bg-canvas p-2.5 space-y-2">
                <input
                  type="text"
                  required
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Nome da pasta (ex.: N-Petrobras)"
                  className="h-8 w-full rounded border border-line-strong bg-surface px-2 text-xs"
                />
                <select
                  value={newFolderGroup}
                  onChange={(e) => setNewFolderGroup(e.target.value)}
                  className="h-8 w-full rounded border border-line-strong bg-surface px-2 text-xs"
                >
                  {SOURCE_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      Grupo: {g}
                    </option>
                  ))}
                </select>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewFolderOpen(false)}
                    className="rounded px-2 py-1 text-[11px] text-ink-muted hover:text-ink"
                  >
                    Cancelar
                  </button>
                  <button type="submit" className="rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white">
                    Criar
                  </button>
                </div>
              </form>
            )}

            <div className="p-2 space-y-0.5 max-h-[460px] overflow-y-auto">
              <button
                type="button"
                onClick={() => setSelectedFolderId(null)}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-xs ${
                  selectedFolderId === null ? 'bg-blue-50 text-accent font-semibold' : 'text-ink-secondary hover:bg-canvas'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Folder className="h-3.5 w-3.5" />
                  Todas as pastas
                </span>
                <span className="font-mono text-[10px] tabular-nums">
                  {folders.reduce((s, f) => s + f.documentCount, 0)}
                </span>
              </button>

              {folders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSelectedFolderId(f.id)}
                  className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs ${
                    selectedFolderId === f.id ? 'bg-blue-50 text-accent font-semibold' : 'text-ink-secondary hover:bg-canvas'
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="shrink-0 font-mono text-[10px] text-ink-muted">P{f.precedenceRank}</span>
                    <span className="truncate">{f.name}</span>
                  </div>
                  <span className="ml-2 shrink-0 font-mono text-[10px] tabular-nums">{f.documentCount}</span>
                </button>
              ))}
            </div>
          </section>

          {/* Center: Documents Table */}
          <section className="xl:col-span-6 rounded-lg border border-line bg-surface overflow-hidden flex flex-col">
            <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
              <span className="text-xs font-semibold text-ink">
                Documentos Indexados ({documents.length})
              </span>
              <button
                type="button"
                onClick={() => setUploadOpen((v) => !v)}
                data-testid="upload-doc-toggle"
                className="inline-flex items-center gap-1.5 rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover"
              >
                <Upload className="h-3 w-3" />
                Upload IDP
              </button>
            </div>

            {uploadOpen && (
              <form onSubmit={handleUpload} className="border-b border-line bg-canvas p-3 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Código (ex.: API-17D)"
                    value={uploadCode}
                    onChange={(e) => setUploadCode(e.target.value)}
                    className="h-8 rounded border border-line-strong bg-surface px-2 text-xs font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Versão (ex.: Rev. 1)"
                    value={uploadVersion}
                    onChange={(e) => setUploadVersion(e.target.value)}
                    className="h-8 rounded border border-line-strong bg-surface px-2 text-xs font-mono"
                  />
                </div>
                <input
                  type="text"
                  placeholder="Título da norma ou especificação"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  className="h-8 w-full rounded border border-line-strong bg-surface px-2 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={uploadValidity}
                    onChange={(e) => setUploadValidity(e.target.value as DocValidityStatus)}
                    className="h-8 rounded border border-line-strong bg-surface px-2 text-xs"
                  >
                    <option value="Vigente">Vigente</option>
                    <option value="Em Revisão">Em Revisão</option>
                    <option value="Obsoleta">Obsoleta</option>
                  </select>
                  <input
                    type="file"
                    accept=".pdf,.docx,.xlsx,.txt,.md,.csv"
                    onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                    className="text-[11px] file:mr-2 file:rounded file:border-0 file:bg-slate-900 file:px-2 file:py-1 file:text-[11px] file:text-white"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setUploadOpen(false)}
                    className="rounded px-2.5 py-1 text-[11px] text-ink-muted"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-accent px-3 py-1 text-[11px] font-medium text-white hover:bg-accent-hover"
                  >
                    Enviar e Indexar
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-muted text-[11px] font-medium text-ink-muted border-b border-line">
                  <tr>
                    <th className="px-3 py-2">Código / Título</th>
                    <th className="px-2 py-2">Rev.</th>
                    <th className="px-2 py-2">Vigência</th>
                    <th className="px-2 py-2 text-right">Cláusulas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {documents.map((doc) => {
                    const active = selectedDoc?.id === doc.id;
                    return (
                      <tr
                        key={doc.id}
                        onClick={() => setSelectedDoc(doc)}
                        className={`cursor-pointer transition-colors ${
                          active ? 'bg-blue-50/70' : 'hover:bg-canvas'
                        }`}
                      >
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-ink">{doc.code}</span>
                            <span className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[9px] uppercase text-ink-muted">
                              {doc.sourceType}
                            </span>
                          </div>
                          <div className="text-[11px] text-ink-secondary truncate max-w-[240px]">{doc.title}</div>
                        </td>
                        <td className="px-2 py-2.5 font-mono text-[11px] text-ink-secondary whitespace-nowrap">
                          {doc.version}
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${VALIDITY_STYLE[doc.validity]}`}>
                            {doc.validity}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-[11px] tabular-nums text-ink-secondary">
                          {doc.clauseCount}
                        </td>
                      </tr>
                    );
                  })}
                  {documents.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3 py-8 text-center text-xs text-ink-muted">
                        Nenhum documento nesta pasta. Clique em Upload IDP.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Right: Metadata & Clauses Preview */}
          <section className="xl:col-span-4 rounded-lg border border-line bg-surface overflow-hidden flex flex-col">
            <div className="border-b border-line px-3 py-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">Metadados & Cláusulas Extraídas</span>
              {selectedDoc && (
                <div className="flex items-center gap-1">
                  {selectedDoc.hasFile && (
                    <button
                      type="button"
                      onClick={() =>
                        platformApi
                          .downloadDocument(selectedDoc.id, selectedDoc.fileName)
                          .catch((err) => showToast('err', err instanceof Error ? err.message : 'Erro no download.'))
                      }
                      className="rounded border border-line p-1 text-ink-secondary hover:bg-canvas"
                      title="Baixar arquivo original"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleReprocess(selectedDoc.id)}
                    className="rounded border border-line p-1 text-ink-secondary hover:bg-canvas"
                    title="Reprocessar IDP"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDoc(selectedDoc)}
                    className="rounded border border-line p-1 text-danger hover:bg-red-50"
                    title="Remover documento"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {selectedDoc ? (
              <div className="p-3 space-y-3 overflow-y-auto max-h-[480px]">
                <div>
                  <div className="font-mono text-xs font-semibold text-accent">{selectedDoc.code} · {selectedDoc.version}</div>
                  <h2 className="text-sm font-semibold text-ink mt-0.5 leading-snug">{selectedDoc.title}</h2>
                  {selectedDoc.description && (
                    <p className="mt-1 text-[11px] text-ink-secondary">{selectedDoc.description}</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-md border border-line bg-canvas p-2.5 text-[11px]">
                  <div>
                    <div className="text-ink-muted">Vigência</div>
                    <select
                      value={selectedDoc.validity}
                      onChange={(e) => handleChangeValidity(selectedDoc.id, e.target.value as DocValidityStatus)}
                      className="mt-0.5 h-7 w-full rounded border border-line-strong bg-surface px-1.5 text-[11px] font-medium"
                    >
                      <option value="Vigente">Vigente</option>
                      <option value="Em Revisão">Em Revisão</option>
                      <option value="Obsoleta">Obsoleta</option>
                    </select>
                  </div>
                  <div>
                    <div className="text-ink-muted">SHA-256</div>
                    <div className="mt-1.5 font-mono text-[10px] text-ink truncate" title={selectedDoc.sha256}>
                      {selectedDoc.sha256.slice(0, 16)}…
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-ink-secondary">
                    Cláusulas segmentadas ({docClauses.length})
                  </div>
                  {docClauses.slice(0, 15).map((c) => (
                    <div key={c.id} className="rounded border border-line bg-canvas/70 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-ink">
                          §{c.clauseNumber} {c.title}
                        </span>
                        <span className="font-mono text-[10px] text-ink-muted">p.{c.page}</span>
                      </div>
                      <p className="mt-1 text-ink-secondary leading-relaxed">{c.text}</p>
                      {c.citedCodes.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {c.citedCodes.map((cc) => (
                            <span key={cc} className="rounded bg-blue-50 border border-blue-100 px-1 py-0.5 font-mono text-[9px] text-blue-700">
                              {cc}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {docClauses.length === 0 && (
                    <div className="text-xs text-ink-muted py-4 text-center">
                      <FileText className="h-5 w-5 mx-auto mb-1 opacity-50" />
                      Nenhuma cláusula indexada neste documento.
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-ink-muted">
                Selecione um documento para inspecionar metadados e cláusulas extraídas.
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: SITES MONITORADOS */}
      {tab === 'sites' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleAddSite} className="lg:col-span-4 rounded-lg border border-line bg-surface p-4 space-y-3 h-fit">
            <h2 className="text-sm font-semibold text-ink">Cadastrar Portal Regulatório</h2>
            <p className="text-[11px] text-ink-muted">
              O crawler verifica alterações de conteúdo via hash SHA-256 (endereços internos/loopback são bloqueados por SSRF guard).
            </p>
            <input
              type="text"
              required
              placeholder="Nome (ex.: Resoluções ANP SGIP)"
              value={siteName}
              onChange={(e) => setSiteName(e.target.value)}
              className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
            />
            <input
              type="url"
              required
              placeholder="https://www.gov.br/anp/..."
              value={siteUrl}
              onChange={(e) => setSiteUrl(e.target.value)}
              className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs font-mono"
            />
            <select
              value={siteGroup}
              onChange={(e) => setSiteGroup(e.target.value)}
              className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
            >
              {SOURCE_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-accent text-xs font-medium text-white hover:bg-accent-hover"
            >
              <Plus className="h-3.5 w-3.5" />
              Monitorar Site
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {sites.map((site) => {
              const logs = siteLogs[site.id] || [];
              return (
                <div key={site.id} className="rounded-lg border border-line bg-surface p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-ink">{site.name}</span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                            site.lastStatus === 'alterado'
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : site.lastStatus === 'ok'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : site.lastStatus === 'erro'
                              ? 'border-red-200 bg-red-50 text-danger'
                              : 'border-line bg-surface-muted text-ink-muted'
                          }`}
                        >
                          {site.lastStatus}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-ink-muted truncate mt-0.5">{site.url}</div>
                      <div className="text-xs text-ink-secondary mt-1.5">{site.lastMessage}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleCheckSite(site.id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded bg-accent px-2.5 text-[11px] font-medium text-white hover:bg-accent-hover"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Verificar agora
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadSiteLogs(site.id)}
                        className="h-8 rounded border border-line bg-canvas px-2.5 text-[11px] font-medium text-ink-secondary hover:text-ink"
                      >
                        Logs
                      </button>
                    </div>
                  </div>
                  {logs.length > 0 && (
                    <div className="mt-3 border-t border-line pt-2.5 space-y-1">
                      {logs.slice(0, 5).map((l) => (
                        <div key={l.id} className="flex items-center justify-between text-[11px] text-ink-secondary">
                          <span className="truncate">
                            <span className="font-mono text-[10px] text-ink-muted mr-2">
                              {new Date(l.checkedAt).toLocaleString('pt-BR')}
                            </span>
                            {l.message}
                          </span>
                          {l.sha256 && <span className="font-mono text-[10px] text-ink-muted">{l.sha256.slice(0, 10)}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB: CONECTORES API */}
      {tab === 'apis' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleAddConnector} className="lg:col-span-4 rounded-lg border border-line bg-surface p-4 space-y-3 h-fit">
            <h2 className="text-sm font-semibold text-ink">Novo Conector (REST / SharePoint)</h2>
            <p className="text-[11px] text-ink-muted">
              Integra APIs externas ou bibliotecas do Microsoft SharePoint Online (Graph API + Entra ID + deduplicação eTag/SHA-256).
            </p>
            <select
              value={connType}
              onChange={(e) => setConnType(e.target.value as ApiConnectorType)}
              className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2 text-xs font-medium"
            >
              <option value="GENERIC_REST">API REST Genérica</option>
              <option value="MICROSOFT_SHAREPOINT_GRAPH">Microsoft SharePoint (Graph API)</option>
            </select>
            <input
              type="text"
              required
              placeholder="Nome do conector"
              value={connName}
              onChange={(e) => setConnName(e.target.value)}
              className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
            />
            {connType === 'MICROSOFT_SHAREPOINT_GRAPH' ? (
              <div className="space-y-2.5">
                <input
                  type="text"
                  required
                  placeholder="Tenant ID (Entra ID)"
                  value={spTenantId}
                  onChange={(e) => setSpTenantId(e.target.value)}
                  className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder="Client ID (App Registration)"
                  value={spClientId}
                  onChange={(e) => setSpClientId(e.target.value)}
                  className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs font-mono"
                />
                <input
                  type="password"
                  required
                  placeholder="Client Secret (AES-256-GCM)"
                  value={spClientSecret}
                  onChange={(e) => setSpClientSecret(e.target.value)}
                  className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Site ID do SharePoint"
                  value={spSiteId}
                  onChange={(e) => setSpSiteId(e.target.value)}
                  className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs font-mono"
                />
                <input
                  type="text"
                  placeholder="Pasta no Drive (ex.: /Normas/Vigentes)"
                  value={spFolderPath}
                  onChange={(e) => setSpFolderPath(e.target.value)}
                  className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs font-mono"
                />
              </div>
            ) : (
              <>
                <input
                  type="url"
                  required
                  placeholder="https://api.exemplo.com/standards"
                  value={connUrl}
                  onChange={(e) => setConnUrl(e.target.value)}
                  className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs font-mono"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={connAuthType}
                    onChange={(e) => setConnAuthType(e.target.value as 'none' | 'bearer' | 'api_key')}
                    className="h-9 rounded-md border border-line-strong bg-canvas px-2 text-xs"
                  >
                    <option value="none">Sem Auth</option>
                    <option value="bearer">Bearer Token</option>
                    <option value="api_key">API Key</option>
                  </select>
                  <input
                    type="text"
                    placeholder="JSONPath (items)"
                    value={connJsonPath}
                    onChange={(e) => setConnJsonPath(e.target.value)}
                    className="h-9 rounded-md border border-line-strong bg-canvas px-2 text-xs font-mono"
                  />
                </div>
                {connAuthType !== 'none' && (
                  <input
                    type="password"
                    placeholder="Credencial / Token (AES-256-GCM)"
                    value={connSecret}
                    onChange={(e) => setConnSecret(e.target.value)}
                    className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
                  />
                )}
              </>
            )}
            <select
              value={connGroup}
              onChange={(e) => setConnGroup(e.target.value)}
              className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
            >
              {SOURCE_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-accent text-xs font-medium text-white hover:bg-accent-hover"
            >
              <PlugZap className="h-3.5 w-3.5" />
              Registrar Conector
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {connectors.map((c) => (
              <div key={c.id} className="rounded-lg border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink">{c.name}</span>
                      <span className="rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[9px] text-ink-secondary">
                        {c.connectorType === 'MICROSOFT_SHAREPOINT_GRAPH' ? 'SharePoint Graph' : 'REST'}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                          c.healthStatus === 'saudavel'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : c.healthStatus === 'degradado'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-line bg-surface-muted text-ink-muted'
                        }`}
                      >
                        {c.healthStatus}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-ink-muted mt-0.5">
                      {c.connectorType === 'MICROSOFT_SHAREPOINT_GRAPH'
                        ? `Site: ${c.siteId || '—'} · Pasta: ${c.driveFolderPath || '/'}`
                        : `${c.baseUrl} · JSONPath: ${c.jsonPathItems} · Auth: ${c.authType}`}
                    </div>
                    <div className="text-xs text-ink-secondary mt-1.5">{c.lastMessage}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleTestConnector(c.id)}
                      className="h-8 rounded border border-line bg-canvas px-2.5 text-[11px] font-medium text-ink-secondary hover:text-ink"
                    >
                      Testar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSyncConnector(c.id)}
                      data-testid={`sync-connector-${c.id}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded bg-accent px-2.5 text-[11px] font-medium text-white hover:bg-accent-hover"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Sincronizar
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: PRECEDENCIA */}
      {tab === 'precedencia' && (
        <div className="max-w-2xl rounded-lg border border-line bg-surface overflow-hidden">
          <div className="border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold text-ink">Hierarquia de Precedência Normativa</h2>
            <p className="text-xs text-ink-muted">
              Quando duas normas entram em conflito na auditoria, a fonte de rank menor (topo) prevalece automaticamente.
            </p>
          </div>
          <div className="divide-y divide-line">
            {precedence.map((rule, idx) => (
              <div key={rule.sourceGroup} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 font-mono text-xs font-semibold text-white">
                    {rule.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink">{rule.label}</div>
                    <div className="text-[11px] text-ink-secondary truncate">{rule.description}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => handleMovePrecedence(idx, -1)}
                    aria-label="Subir prioridade"
                    className="rounded border border-line p-1 text-ink-secondary hover:bg-canvas disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === precedence.length - 1}
                    onClick={() => handleMovePrecedence(idx, 1)}
                    aria-label="Descer prioridade"
                    className="rounded border border-line p-1 text-ink-secondary hover:bg-canvas disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

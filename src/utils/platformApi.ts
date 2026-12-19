import type {
  AiAuthMode,
  AiProviderConfig,
  AiProviderMode,
  ApiConnector,
  ApiConnectorType,
  AuditRun,
  AuditTrailEntry,
  AuthUser,
  BaselineDiffRow,
  BomEquipment,
  CommercialBaseline,
  DeviationRecordType,
  DiffSegment,
  ImpactGraphEdge,
  ImpactGraphNode,
  KnowledgeFolder,
  MocRecord,
  MocStatus,
  MonitoredSite,
  NormDocument,
  PlatformAlert,
  PrecedenceRule,
  ProjectBaseline,
  ProjectFolderCode,
  ProjectFolderNode,
  ProjectSummary,
  RecurringCardStatus,
  RecurringCategory,
  RecurringKnowledgeCard,
  RequirementEvidence,
  RequirementItem,
  RevisionImpactAssessment,
  RiskLevel,
  SearchHit,
  SiteCrawlLog,
  StageOverview,
  StandardClause,
  UserRole,
} from '../types/platform';
import type { ParsedImportPayload } from '../types/audit';

let memoryAccessToken: string | null = null;
let memoryRefreshToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;
let inflightRefresh: Promise<boolean> | null = null;

export function setAuthSession(accessToken: string | null, refreshToken?: string | null) {
  memoryAccessToken = accessToken;
  if (refreshToken !== undefined) {
    memoryRefreshToken = refreshToken;
  }
}

export function clearAuthSession() {
  memoryAccessToken = null;
  memoryRefreshToken = null;
}

export function getAuthToken(): string | null {
  return memoryAccessToken;
}

export function getRefreshToken(): string | null {
  return memoryRefreshToken;
}

export function setOnUnauthorized(handler: (() => void) | null) {
  onUnauthorizedHandler = handler;
}

async function tryRefreshSession(): Promise<boolean> {
  if (!memoryRefreshToken) return false;
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    try {
      const resp = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: memoryRefreshToken }),
      });
      if (!resp.ok) {
        clearAuthSession();
        return false;
      }
      const data = (await resp.json()) as {
        accessToken: string;
        refreshToken: string;
      };
      setAuthSession(data.accessToken, data.refreshToken);
      return true;
    } catch {
      clearAuthSession();
      return false;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

async function authedFetch(path: string, init?: RequestInit, retryOn401 = true): Promise<Response> {
  const headers: Record<string, string> = {
    ...((init?.headers as Record<string, string>) || {}),
  };
  if (memoryAccessToken) {
    headers.Authorization = `Bearer ${memoryAccessToken}`;
  }
  const resp = await fetch(path, { ...init, headers });
  if (
    resp.status === 401 &&
    retryOn401 &&
    !path.includes('/api/v1/auth/login') &&
    !path.includes('/api/v1/auth/refresh')
  ) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return authedFetch(path, init, false);
    }
    onUnauthorizedHandler?.();
  }
  return resp;
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  };
  const resp = await authedFetch(path, { ...init, headers });
  const contentType = resp.headers.get('content-type') || '';
  if (!resp.ok) {
    let errMsg = `Erro HTTP ${resp.status}`;
    if (contentType.includes('application/json')) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (data.error) errMsg = data.error;
    } else {
      const text = await resp.text().catch(() => '');
      if (text) errMsg = text.slice(0, 180);
    }
    throw new Error(errMsg);
  }
  if (contentType.includes('application/json')) {
    return (await resp.json()) as T;
  }
  return (await resp.text()) as unknown as T;
}

async function triggerAuthenticatedDownload(path: string, fallbackFileName: string): Promise<void> {
  const resp = await authedFetch(path, { method: 'GET' });
  if (!resp.ok) {
    let errMsg = `Erro ao baixar arquivo (HTTP ${resp.status}).`;
    const ct = resp.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const body = (await resp.json().catch(() => ({}))) as { error?: string };
      if (body.error) errMsg = body.error;
    }
    throw new Error(errMsg);
  }
  const blob = await resp.blob();
  const disposition = resp.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const fileName = match?.[1] || fallbackFileName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

export interface TransactionalImportItem {
  code?: string;
  title: string;
  text: string;
  category?: string;
  sourceDocCode?: string | null;
  sourceDocVersion?: string | null;
  sourceClauseNumber?: string | null;
  verificationMethod?: string;
  obligation?: string;
  status?: string;
}

export interface TransactionalImportResponse {
  projectId: string;
  equipmentId: string | null;
  baselineId: string | null;
  insertedCount: number;
  insertedIds: string[];
  skippedDuplicates: string[];
}

export const platformApi = {
  // Auth & Users
  getMe: () => apiRequest<{ user: AuthUser }>('/api/v1/auth/me'),
  listUsers: () => apiRequest<AuthUser[]>('/api/v1/users'),
  createUser: (payload: {
    name: string;
    email: string;
    password: string;
    role: UserRole;
    department: string;
  }) =>
    apiRequest<AuthUser>('/api/v1/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (email: string, password: string) =>
    apiRequest<{ accessToken: string; refreshToken: string; expiresIn: number; user: AuthUser }>(
      '/api/v1/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }
    ),
  logout: async () => {
    try {
      await apiRequest<{ ok: boolean }>('/api/v1/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: memoryRefreshToken }),
      });
    } finally {
      clearAuthSession();
    }
  },

  // Precedence
  getPrecedence: () => apiRequest<PrecedenceRule[]>('/api/v1/precedence'),
  updatePrecedence: (rules: PrecedenceRule[]) =>
    apiRequest<PrecedenceRule[]>('/api/v1/precedence', {
      method: 'PUT',
      body: JSON.stringify({ rules }),
    }),

  // Knowledge Hub: Folders & Documents
  listFolders: () => apiRequest<KnowledgeFolder[]>('/api/v1/folders'),
  createFolder: (payload: { name: string; parentId?: string | null; sourceGroup: string; description?: string }) =>
    apiRequest<KnowledgeFolder>('/api/v1/folders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteFolder: (id: string) =>
    apiRequest<{ removed: string }>(`/api/v1/folders/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listDocuments: (
    folderId?: string | null,
    referenceOnly?: boolean,
    projectId?: string | null,
    projectFolderCode?: ProjectFolderCode | null
  ) => {
    const params = new URLSearchParams();
    if (folderId) params.set('folderId', folderId);
    if (referenceOnly) params.set('reference', 'true');
    if (projectId) params.set('projectId', projectId);
    if (projectFolderCode) params.set('projectFolderCode', projectFolderCode);
    const qs = params.toString();
    return apiRequest<NormDocument[]>(`/api/v1/documents${qs ? `?${qs}` : ''}`);
  },
  getDocumentClauses: (docId: string) =>
    apiRequest<StandardClause[]>(`/api/v1/documents/${encodeURIComponent(docId)}/clauses`),
  uploadDocument: (payload: {
    folderId: string;
    projectId?: string | null;
    projectFolderCode?: ProjectFolderCode | null;
    code?: string;
    title?: string;
    version?: string;
    validity?: string;
    description?: string;
    fileName: string;
    mimeType?: string;
    contentBase64?: string;
    rawText?: string;
  }) =>
    apiRequest<{ id: string; code: string; version: string; clauseCount: number; suspectLinksMarked: number }>(
      '/api/v1/documents/upload',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  updateDocument: (id: string, payload: { validity?: string; title?: string; version?: string }) =>
    apiRequest<{ id: string; validity: string; title: string; version: string }>(
      `/api/v1/documents/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),
  reprocessDocument: (id: string) =>
    apiRequest<{ id: string; clauseCount: number }>(`/api/v1/documents/${encodeURIComponent(id)}/reprocess`, {
      method: 'POST',
    }),
  downloadDocument: (id: string, fileName: string) =>
    triggerAuthenticatedDownload(`/api/v1/documents/${encodeURIComponent(id)}/download`, fileName),
  deleteDocument: (id: string) =>
    apiRequest<{ removed: string }>(`/api/v1/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Importer (Excel / Word / CSV)
  downloadImportTemplate: (format: 'xlsx' | 'csv') =>
    triggerAuthenticatedDownload(
      `/api/import/template?format=${format}`,
      format === 'csv' ? 'modelo_catalogo_nm.csv' : 'modelo_importacao.xlsx'
    ),
  parseImportFile: (fileName: string, contentBase64: string) =>
    apiRequest<ParsedImportPayload>('/api/import/parse', {
      method: 'POST',
      body: JSON.stringify({ fileName, contentBase64 }),
    }),
  classifyImportWithAi: (fileName: string, rawText: string) =>
    apiRequest<{
      catalogItems?: ParsedImportPayload['catalogItems'];
      bomItems?: ParsedImportPayload['bomItems'];
      findings?: ParsedImportPayload['findings'];
      tdpRows?: ParsedImportPayload['tdpRows'];
    }>('/api/import/classify-ai', {
      method: 'POST',
      body: JSON.stringify({ fileName, rawText }),
    }),
  importRequirementsToProject: (
    projectId: string,
    payload: {
      fileName: string;
      equipmentId?: string | null;
      baselineId?: string | null;
      items: TransactionalImportItem[];
    }
  ) =>
    apiRequest<TransactionalImportResponse>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/import-requirements`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  // Monitored Sites
  listSites: () => apiRequest<MonitoredSite[]>('/api/v1/sites'),
  createSite: (payload: { name: string; url: string; sourceGroup: string; scheduleCron?: string }) =>
    apiRequest<MonitoredSite>('/api/v1/sites', { method: 'POST', body: JSON.stringify(payload) }),
  checkSite: (id: string) =>
    apiRequest<{ id: string; status: string; changed: boolean; sha256: string; httpCode: number; message: string }>(
      `/api/v1/sites/${encodeURIComponent(id)}/check`,
      { method: 'POST' }
    ),
  getSiteLogs: (id: string) => apiRequest<SiteCrawlLog[]>(`/api/v1/sites/${encodeURIComponent(id)}/logs`),
  deleteSite: (id: string) =>
    apiRequest<{ removed: string }>(`/api/v1/sites/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // API Connectors
  listConnectors: () => apiRequest<ApiConnector[]>('/api/v1/connectors'),
  createConnector: (payload: {
    name: string;
    connectorType?: ApiConnectorType;
    baseUrl?: string;
    authType: string;
    authHeaderName?: string;
    credentialSecret?: string;
    tenantId?: string;
    clientId?: string;
    clientSecret?: string;
    siteId?: string;
    driveFolderPath?: string;
    jsonPathItems?: string;
    sourceGroup: string;
    scheduleCron?: string;
  }) => apiRequest<ApiConnector>('/api/v1/connectors', { method: 'POST', body: JSON.stringify(payload) }),
  testConnector: (id: string) =>
    apiRequest<{ ok: boolean; status: number; itemCount: number; message?: string }>(
      `/api/v1/connectors/${encodeURIComponent(id)}/test`,
      { method: 'POST' }
    ),
  syncConnector: (id: string) =>
    apiRequest<{ ok: boolean; totalRead: number; importedCount: number; usedCache: boolean }>(
      `/api/v1/connectors/${encodeURIComponent(id)}/sync`,
      { method: 'POST' }
    ),
  deleteConnector: (id: string) =>
    apiRequest<{ removed: string }>(`/api/v1/connectors/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Alerts
  listAlerts: () => apiRequest<PlatformAlert[]>('/api/v1/alerts'),
  markAlertRead: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/v1/alerts/${encodeURIComponent(id)}/read`, { method: 'POST' }),
  markAllAlertsRead: () => apiRequest<{ ok: boolean }>('/api/v1/alerts/read-all', { method: 'POST' }),

  // Search, Hover Card, Diff & Graph
  search: (q: string) => apiRequest<{ query: string; hits: SearchHit[] }>(`/api/v1/search?q=${encodeURIComponent(q)}`),
  lookupClause: (code: string) =>
    apiRequest<{
      docId: string;
      code: string;
      title: string;
      version: string;
      validity: string;
      sourceGroup: string;
      clause: { clauseNumber: string; title: string; text: string; page: number; obligation: string } | null;
    }>(`/api/v1/clauses/lookup?code=${encodeURIComponent(code)}`),
  getDiff: (leftDocId: string, rightDocId: string) =>
    apiRequest<{
      leftDoc: { id: string; code: string; title: string; version: string; validity: string };
      rightDoc: { id: string; code: string; title: string; version: string; validity: string };
      summary: { equal: number; modified: number; inserted: number; deleted: number };
      segments: DiffSegment[];
    }>(`/api/v1/diff?leftDocId=${encodeURIComponent(leftDocId)}&rightDocId=${encodeURIComponent(rightDocId)}`),
  getGraph: (projectId: string, docCode?: string | null) => {
    const qs = new URLSearchParams({ projectId });
    if (docCode) qs.set('docCode', docCode);
    return apiRequest<{ nodes: ImpactGraphNode[]; edges: ImpactGraphEdge[] }>(`/api/v1/graph?${qs.toString()}`);
  },

  // Audit Studio
  listAudits: (projectId?: string) =>
    apiRequest<AuditRun[]>(`/api/v1/audits${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`),
  getAuditRun: (runId: string) => apiRequest<AuditRun>(`/api/v1/audits/${encodeURIComponent(runId)}`),
  runAudit: (payload: {
    projectId: string;
    documentId?: string;
    documentName?: string;
    rawText?: string;
    fileName?: string;
    contentBase64?: string;
    enrichWithAi?: boolean;
  }) =>
    apiRequest<{
      runId: string;
      overallQualityScore: number;
      complianceRate: number;
      totalClauses: number;
      aiEnriched: boolean;
      aiProviderUsed?: string;
      recurringHitsCount?: number;
    }>('/api/v1/audits/run', { method: 'POST', body: JSON.stringify(payload) }),
  decideFinding: (findingId: string, decision: 'aceito' | 'moc_aberto' | 'falso_positivo', note?: string) =>
    apiRequest<{ id: string; decision: string; linkedMocId: string | null; decidedBy: string; decidedAt: string }>(
      `/api/v1/audits/findings/${encodeURIComponent(findingId)}/decide`,
      { method: 'POST', body: JSON.stringify({ decision, note }) }
    ),

  // Projects, Folders, Commercial Baselines, Multi-Year Revisions, BOM, Requirements
  listProjects: () => apiRequest<ProjectSummary[]>('/api/v1/projects'),
  createProject: (payload: {
    code: string;
    name: string;
    clientName?: string;
    salesOwner?: string;
    commercialValue?: number;
    currency?: string;
    contractedDeadline?: string;
    contractDurationYears?: number;
    field?: string;
    wellName?: string;
    operator?: string;
    waterDepthM?: number;
    pressurePsi?: number;
    serviceClass?: string;
    description?: string;
  }) =>
    apiRequest<{ id: string; code: string; name: string; folderPrefixS3?: string }>('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getProjectFolders: (projectId: string) =>
    apiRequest<ProjectFolderNode[]>(`/api/v1/projects/${encodeURIComponent(projectId)}/folders`),
  listCommercialBaselines: (projectId: string) =>
    apiRequest<CommercialBaseline[]>(`/api/v1/projects/${encodeURIComponent(projectId)}/commercial-baselines`),
  saveGate2Assessment: (
    projectId: string,
    payload: {
      offeredValue: number;
      currency?: string;
      negotiatedDeadline?: string;
      contractedDeadlineDays?: number;
      promisedScope: string;
      technicalScopeSummary: string;
      hiddenCosts?: string[] | string;
      scheduleConflicts?: string[] | string;
      proposalQualifications?: string[] | string;
    }
  ) =>
    apiRequest<{
      id: string;
      hiddenCosts: string[];
      scheduleConflicts: string[];
      proposalQualifications: string[];
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/commercial-baselines`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  freezeGate3Baseline: (
    projectId: string,
    payload: {
      offeredValue: number;
      currency?: string;
      negotiatedDeadline?: string;
      contractedDeadlineDays?: number;
      promisedScope: string;
      technicalScopeSummary: string;
    }
  ) =>
    apiRequest<{
      id: string;
      versionLabel: string;
      snapshotHash: string;
      signedBy: string;
      signedRole: string;
      signedAt: string;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/commercial-baselines/freeze`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listProjectRevisions: (projectId: string) =>
    apiRequest<RevisionImpactAssessment[]>(`/api/v1/projects/${encodeURIComponent(projectId)}/revisions`),
  createRevisionAssessment: (
    projectId: string,
    payload: {
      yearNumber: number;
      revisionLabel: string;
      documentId?: string | null;
      previousDocId?: string | null;
      baselineDocId?: string | null;
      impactoTecnico: string;
      impactoPrazoDias: number;
      impactoFinanceiroEstimado: number;
      currency?: string;
      geraAditivoContratual: boolean;
    }
  ) =>
    apiRequest<RevisionImpactAssessment>(`/api/v1/projects/${encodeURIComponent(projectId)}/revisions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBom: (projectId: string) => apiRequest<BomEquipment[]>(`/api/v1/projects/${encodeURIComponent(projectId)}/bom`),
  createBom: (
    projectId: string,
    payload: {
      code: string;
      name: string;
      discipline?: string;
      criticality?: RiskLevel;
      supplier?: string;
      materialClass?: string;
      pressureRatingPsi?: number;
    }
  ) =>
    apiRequest<{ id: string; projectId: string; code: string; name: string }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/bom`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  listRequirements: (projectId: string) =>
    apiRequest<RequirementItem[]>(`/api/v1/projects/${encodeURIComponent(projectId)}/requirements`),
  createRequirement: (
    projectId: string,
    payload: {
      code?: string;
      title: string;
      text: string;
      category?: string;
      equipmentId?: string;
      sourceDocCode?: string;
      sourceDocVersion?: string;
      sourceClauseNumber?: string;
      verificationMethod?: string;
    }
  ) =>
    apiRequest<{ id: string; code: string; qualityScore: number }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/requirements`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  updateRequirement: (
    id: string,
    payload: Partial<{
      title: string;
      text: string;
      status: string;
      supplierClaim: string;
      verificationMethod: string;
      suspectLink: boolean;
    }>
  ) =>
    apiRequest<{ id: string; status: string; qualityScore: number; suspectLink: boolean; updatedAt: string }>(
      `/api/v1/requirements/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),
  listEvidence: (requirementId: string) =>
    apiRequest<RequirementEvidence[]>(`/api/v1/requirements/${encodeURIComponent(requirementId)}/evidence`),
  addEvidence: (requirementId: string, payload: { type: string; title: string; fileName?: string; notes?: string }) =>
    apiRequest<RequirementEvidence>(`/api/v1/requirements/${encodeURIComponent(requirementId)}/evidence`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listBaselines: (projectId: string) =>
    apiRequest<ProjectBaseline[]>(`/api/v1/projects/${encodeURIComponent(projectId)}/baselines`),
  freezeBaseline: (projectId: string, name: string, description: string) =>
    apiRequest<{ id: string; name: string; requirementCount: number; createdAt: string }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/baselines`,
      { method: 'POST', body: JSON.stringify({ name, description }) }
    ),
  compareBaselines: (leftId: string, rightId: string) =>
    apiRequest<{ leftName: string; rightName: string; diffs: BaselineDiffRow[] }>(
      `/api/v1/baselines/compare?leftId=${encodeURIComponent(leftId)}&rightId=${encodeURIComponent(rightId)}`
    ),

  // Stage-Gates, MOC & DataBook
  getStageGates: (projectId: string) =>
    apiRequest<{
      currentStage: number;
      totalRequirements: number;
      conformingRequirements: number;
      compliancePct: number;
      openMocs: number;
      stages: StageOverview[];
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/stage-gates`),
  toggleStageCheck: (checkId: string, completed: boolean, evidenceNote?: string) =>
    apiRequest<{ id: string; completed: boolean; evidenceNote: string }>(
      `/api/v1/stage-gates/${encodeURIComponent(checkId)}`,
      { method: 'PATCH', body: JSON.stringify({ completed, evidenceNote }) }
    ),
  changeProjectStage: (projectId: string, stageNumber: number) =>
    apiRequest<{ projectId: string; currentStage: number }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/stage`,
      { method: 'POST', body: JSON.stringify({ stageNumber }) }
    ),
  downloadDataBook: (projectId: string, format: 'html' | 'csv' | 'json', projectCode: string) =>
    triggerAuthenticatedDownload(
      `/api/v1/projects/${encodeURIComponent(projectId)}/databook?format=${format}`,
      `databook_${projectCode}.${format}`
    ),

  listMocs: (projectId: string) => apiRequest<MocRecord[]>(`/api/v1/projects/${encodeURIComponent(projectId)}/mocs`),
  createMoc: (
    projectId: string,
    payload: {
      title: string;
      recordType?: DeviationRecordType;
      linkedDiffId?: string | null;
      impactDays?: number;
      impactValue?: number;
      currency?: string;
      sourceOrigin?: string;
      requirementId?: string;
      normRef: string;
      justification: string;
      mitigationPlan?: string;
      riskLevel: RiskLevel;
      impactCost?: string;
      impactSchedule?: string;
    }
  ) =>
    apiRequest<{ id: string; code: string; recordType?: DeviationRecordType; status: MocStatus; riskLevel: RiskLevel }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/mocs`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  transitionMoc: (mocId: string, status: MocStatus, conditions?: string) =>
    apiRequest<{
      id: string;
      code: string;
      status: MocStatus;
      approvedBy: string | null;
      approvedAt: string | null;
      signatureHash: string | null;
    }>(`/api/v1/mocs/${encodeURIComponent(mocId)}/transition`, {
      method: 'PATCH',
      body: JSON.stringify({ status, conditions }),
    }),

  // Base de Questões Recorrentes (Memória Técnica Global)
  listRecurring: (params?: { q?: string; categoria?: RecurringCategory | ''; status?: RecurringCardStatus | '' }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.categoria) qs.set('categoria', params.categoria);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString();
    return apiRequest<RecurringKnowledgeCard[]>(`/api/v1/recurring${suffix ? `?${suffix}` : ''}`);
  },
  createRecurring: (payload: {
    titulo: string;
    categoria: RecurringCategory;
    clienteReferencia?: string;
    normasRelacionadas?: string[] | string;
    perguntaOuClausulaGatilho: string;
    parecerValidado: string;
    impactoTipicoPrazo?: string;
    impactoTipicoCusto?: string;
    status?: RecurringCardStatus;
    projetoOrigemId?: string | null;
    origemTipo?: string;
    origemRefId?: string | null;
  }) =>
    apiRequest<{ id: string; titulo: string; categoria: RecurringCategory; status: RecurringCardStatus }>(
      '/api/v1/recurring',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  updateRecurringStatus: (id: string, status: RecurringCardStatus) =>
    apiRequest<{ id: string; status: RecurringCardStatus }>(
      `/api/v1/recurring/${encodeURIComponent(id)}/status`,
      { method: 'PATCH', body: JSON.stringify({ status }) }
    ),
  incrementRecurringReuse: (id: string) =>
    apiRequest<{ id: string; vezesReutilizado: number }>(
      `/api/v1/recurring/${encodeURIComponent(id)}/reuse`,
      { method: 'POST' }
    ),

  // Provedores de IA & Microsoft Copilot + Entra ID SSO
  listAiProviders: () => apiRequest<AiProviderConfig[]>('/api/v1/ai-providers'),
  createAiProvider: (payload: {
    name: string;
    mode: AiProviderMode;
    endpoint?: string;
    deploymentName?: string;
    embeddingDeploymentName?: string;
    apiVersion?: string;
    authMode: AiAuthMode;
    tenantId?: string;
    clientId?: string;
    apiKey?: string;
    clientSecret?: string;
    modelName?: string;
    isDefault?: boolean;
  }) =>
    apiRequest<{ id: string; name: string; mode: AiProviderMode; isDefault: boolean }>('/api/v1/ai-providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setDefaultAiProvider: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/v1/ai-providers/${encodeURIComponent(id)}/set-default`, { method: 'POST' }),
  testAiProvider: (id: string) =>
    apiRequest<{ ok: boolean; latencyMs: number; message: string; model?: string }>(
      `/api/v1/ai-providers/${encodeURIComponent(id)}/test`,
      { method: 'POST' }
    ),
  deleteAiProvider: (id: string) =>
    apiRequest<{ removed: string }>(`/api/v1/ai-providers/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getEntraConfig: () => apiRequest<{ enabled: boolean; tenantId: string | null }>('/api/v1/auth/entra/config'),

  // Immutable Audit Logs
  getAuditTrail: (limit = 120) => apiRequest<AuditTrailEntry[]>(`/api/v1/audit-trail?limit=${limit}`),
};

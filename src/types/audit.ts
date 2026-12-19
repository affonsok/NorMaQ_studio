export type DealStatus = 'nao_conforme' | 'atencao' | 'conforme';

export type ChangeCategory =
  | 'material'
  | 'norma'
  | 'dimensao'
  | 'quantidade'
  | 'peso'
  | 'cor_pintura'
  | 'ensaio'
  | 'documento';

export type FindingType = 'divergente' | 'novo' | 'faltante' | 'conforme';

export type RecordKind = 'TQ' | 'RNC' | 'Adicional' | 'Alerta';

export type Severity = 'critica' | 'alta' | 'media' | 'baixa';

export type OwnerRole =
  | 'Gestor de Projeto'
  | 'Qualidade'
  | 'Soldagem'
  | 'Pintura'
  | 'Fabricação'
  | 'Custos / Contratos'
  | 'Doc Control'
  | 'Cliente';

export type DocumentPhase = 'base' | 'nova_revisao';

export type DocumentBucket = 'vigente' | 'obsoleto' | 'referencia' | 'faltante';

export type DocumentStatus =
  | 'recebido'
  | 'faltante'
  | 'alterado'
  | 'novo'
  | 'obsoleto'
  | 'duplicado'
  | 'fora_escopo';

export type TdpRowStatus =
  | 'Liberado'
  | 'Em análise'
  | 'Aguardando TQ'
  | 'Adicional de escopo'
  | 'Obsoleto';

export type SpecStatus = 'atendido' | 'parcial' | 'pendente' | 'nao_atendido';

export type MaterialOrigin = 'Nacional' | 'Importado';

export type AppView =
  | 'visao_geral'
  | 'projetos'
  | 'comparador'
  | 'materiais'
  | 'tq_rnc'
  | 'nova_auditoria'
  | 'log_auditoria'
  | 'configuracoes';

export interface AuditDocument {
  id: string;
  name: string;
  category: string;
  phase: DocumentPhase;
  bucket: DocumentBucket;
  pnRef: string;
  revision: string;
  receivedAt: string;
  pages: number;
  status: DocumentStatus;
  refCode: string;
  excerpt: string;
  duplicateOf?: string;
}

export interface AuditFinding {
  id: string;
  type: FindingType;
  category: ChangeCategory;
  recordKind: RecordKind;
  recordCode: string; // ex.: TQ-014, RNC-008, ADD-003
  severity: Severity;
  pnRef: string;
  clauseRef: string;
  title: string;
  description: string;
  beforeText: string;
  afterText: string;
  specRule: string;
  scopeImpact: boolean;
  costImpactEstimate?: string;
  leadTimeImpact?: string;
  owner: OwnerRole;
  ownerName: string;
  dueDate: string;
  resolved: boolean;
  resolvedAt?: string;
  auditNote: string;
}

export interface SpecCheckItem {
  id: string;
  requirement: string;
  normRef: string;
  category: string;
  status: SpecStatus;
  evidence: string;
  owner: OwnerRole;
}

export interface BomItem {
  id: string;
  projectId: string;
  poCode: string;
  pn: string;
  drawingRef: string;
  position: string;
  nmCode: string;
  description: string;
  material: string;
  materialClass: string;
  normRef: string;
  dimensions: string;
  unitVolumeDm3: number; // volume unitário em dm³ para cálculo real de peso pela densidade
  densityKgDm3: number; // ex.: aço carbono 7.85 kg/dm³, inox 316L 8.00 kg/dm³
  quantity: number;
  testsRequired: string;
  coatingOrWeld: string;
  origin: MaterialOrigin;
  leadTimeDays: number;
  ocNumber: string; // Ordem de Compra (vazio se pendente)
  ocStatus: 'Comprado' | 'Cotação' | 'Pendente' | 'Revisar OC';
}

export interface TdpRow {
  id: string;
  pn: string;
  equipmentName: string;
  previousRev: string;
  currentRev: string;
  receivedAt: string;
  deadlineAt: string;
  weightPrevKg: number;
  weightCurrKg: number;
  status: TdpRowStatus;
  changesSummary: string;
  postedInSystem: boolean;
  scopeAdditional: boolean;
}

export interface MaterialCatalogItem {
  nmCode: string;
  description: string;
  material: string;
  materialClass: string;
  normRef: string;
  densityKgDm3: number;
  requiredTests: string;
  origin: MaterialOrigin;
  avgLeadTimeDays: number;
}

export interface AuditCase {
  id: string;
  poCode: string; // P.O. (Purchase Order)
  costCenter: string; // Centro de custo
  tdpCode: string; // ex.: TDP-XT-REV19
  previousRevLabel: string;
  currentRevLabel: string;
  title: string;
  clientName: string;
  endClient: string;
  segment: string;
  norms: string[];
  contractValue: number;
  receivedAt: string;
  reviewDeadline: string; // 3 dias corridos/úteis para contestar antes de aceite tácito
  auditedAt: string;
  analystName: string;
  source: 'demo' | 'ia' | 'manual';
  hotFolderName?: string;
  hotFolderFingerprint?: string;
  summary: string;
  documents: AuditDocument[];
  findings: AuditFinding[];
  specChecks: SpecCheckItem[];
  tdpRows: TdpRow[];
  bomItems: BomItem[];
}

export type AuditLogCategory =
  | 'configuracao'
  | 'importacao'
  | 'projeto'
  | 'material'
  | 'tdp'
  | 'pendencia'
  | 'pasta_quente'
  | 'documento'
  | 'rollback';

export interface AuditFieldChange {
  field: string;
  before: string;
  after: string;
}

export interface AppSettings {
  currentOperator: string;
  defaultReviewDays: number;
  rovToleranceMm: number;
  weightAlertPercent: number;
  importedLeadTimeAlertDays: number;
  defaultEndClient: string;
  emailSignature: string;
}

export interface AuditSnapshot {
  cases: AuditCase[];
  settings: AppSettings;
  catalog: MaterialCatalogItem[];
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  poCode: string;
  action: string;
  detail: string;
  category?: AuditLogCategory;
  changes?: AuditFieldChange[];
  canRestore: boolean;
  snapshotJson?: string;
}

export type HotFolderRole = 'negociacao' | 'validacao' | 'apoio';

export interface HotFolderFile {
  name: string;
  relativePath: string;
  size: number;
  ext: string;
  updatedAt: string;
  category: string;
}

export interface HotFolderCategory {
  name: string;
  role: HotFolderRole;
  files: HotFolderFile[];
}

export interface HotFolderProject {
  folderName: string;
  displayName: string;
  poCodeHint: string;
  tdpCodeHint: string;
  detectedAt: string;
  updatedAt: string;
  totalFiles: number;
  fingerprint: string;
  categories: HotFolderCategory[];
}

export interface HotFolderStatusResponse {
  projectsPath: string;
  normsPath: string;
  lastScanAt: string;
  watcherActive: boolean;
  normsFiles: HotFolderFile[];
  projects: HotFolderProject[];
}

export interface ApiAuditResponse {
  summary: string;
  missingDocuments: Array<{
    name: string;
    category: string;
    pnRef: string;
    reason: string;
  }>;
  findings: Array<{
    type: 'divergente' | 'novo' | 'faltante' | 'conforme';
    category: ChangeCategory;
    recordKind: RecordKind;
    severity: Severity;
    pnRef: string;
    clauseRef: string;
    title: string;
    description: string;
    beforeText: string;
    afterText: string;
    specRule: string;
    scopeImpact: boolean;
    owner: OwnerRole;
  }>;
  specChecks: Array<{
    requirement: string;
    normRef: string;
    category: string;
    status: SpecStatus;
    evidence: string;
    owner: OwnerRole;
  }>;
}

export type ImportEntityKind = 'catalog' | 'bom' | 'finding' | 'tdp';

export type ImportMode = 'merge' | 'append';

export type ImportedBomDraft = Omit<BomItem, 'id' | 'projectId' | 'poCode'> & {
  poCode?: string;
};

export type ImportedFindingDraft = Omit<AuditFinding, 'id' | 'resolved' | 'resolvedAt'> & {
  poCode?: string;
};

export type ImportedTdpDraft = Omit<TdpRow, 'id'> & {
  poCode?: string;
};

export interface ParsedImportSheetSummary {
  name: string;
  rowCount: number;
  detectedKind: ImportEntityKind | 'desconhecido';
}

export interface ParsedImportPayload {
  fileName: string;
  fileKind: 'xlsx' | 'csv' | 'docx';
  mode: 'estruturado' | 'ia' | 'misto';
  rawTextPreview: string;
  sheets: ParsedImportSheetSummary[];
  warnings: string[];
  catalogItems: MaterialCatalogItem[];
  bomItems: ImportedBomDraft[];
  findings: ImportedFindingDraft[];
  tdpRows: ImportedTdpDraft[];
}

export interface ImportApplyPayload {
  fileName: string;
  targetCaseId: string;
  importMode: ImportMode;
  catalogItems: MaterialCatalogItem[];
  bomItems: ImportedBomDraft[];
  findings: ImportedFindingDraft[];
  tdpRows: ImportedTdpDraft[];
}

export interface ImportApplyStats {
  catalogAdded: number;
  catalogUpdated: number;
  bomAdded: number;
  bomUpdated: number;
  findingsAdded: number;
  findingsUpdated: number;
  tdpAdded: number;
  tdpUpdated: number;
  totalAffected: number;
}



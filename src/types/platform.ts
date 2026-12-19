export type UserRole =
  | 'SUPER_ADMIN'
  | 'DIRETORIA_APROVADOR'
  | 'COMERCIAL_VENDAS'
  | 'ORCAMENTACAO_PROPOSTAS'
  | 'ENGENHARIA_PROJETO'
  | 'QUALIDADE_INSPECAO'
  | 'SUPRIMENTOS'
  | 'CDOC';

export const ALL_USER_ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'DIRETORIA_APROVADOR',
  'COMERCIAL_VENDAS',
  'ORCAMENTACAO_PROPOSTAS',
  'ENGENHARIA_PROJETO',
  'QUALIDADE_INSPECAO',
  'SUPRIMENTOS',
  'CDOC',
];

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  DIRETORIA_APROVADOR: 'Diretoria / Aprovador',
  COMERCIAL_VENDAS: 'Comercial / Vendas',
  ORCAMENTACAO_PROPOSTAS: 'Orçamentação / Propostas',
  ENGENHARIA_PROJETO: 'Engenharia de Projeto',
  QUALIDADE_INSPECAO: 'Qualidade / Inspeção',
  SUPRIMENTOS: 'Suprimentos',
  CDOC: 'CDOC (Controle Documental)',
};

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  active: boolean;
}

export type DocValidityStatus = 'Vigente' | 'Em Revisão' | 'Obsoleta';
export type ObligationLevel = 'mandatoria' | 'recomendacao' | 'informativa';
export type SourceOriginType = 'pasta' | 'site' | 'api';

export type ComplianceStatus =
  | 'CONFORME'
  | 'PARCIALMENTE_CONFORME'
  | 'NAO_CONFORME'
  | 'CONFLITO_NORMATIVO'
  | 'AUSENTE';

export type AuditDecisionStatus = 'pendente' | 'aceito' | 'moc_aberto' | 'falso_positivo';

export type LifecycleStageNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type ProjectFolderCode =
  | '01_Comercial_e_Vendas'
  | '02_Especificacoes_e_Revisoes'
  | '03_Engenharia_e_BOM'
  | '04_Suprimentos_e_Subfornecedores'
  | '05_Qualidade_PIT_e_Inspecao'
  | '06_Desvios_RNC_e_Aditivos'
  | '07_DataBook_e_Entrega';

export type DeadlineStatus = 'NO_PRAZO' | 'ATENCAO' | 'ATRASADO' | 'EM_REVISAO';

export type DeviationRecordType =
  | 'CONCESSAO_TECNICA'
  | 'RNC_INTERNA_FORNECEDOR'
  | 'ADITIVO_PRAZO_VALOR';

export type MocStatus =
  | 'Aberto'
  | 'Em Análise de Risco'
  | 'Aprovado'
  | 'Aprovado com Condições'
  | 'Rejeitado'
  | 'Encerrado';

export type RiskLevel = 'Baixo' | 'Médio' | 'Alto' | 'Crítico';

export type RecurringCategory =
  | 'COMERCIAL_PRAZO'
  | 'ORCAMENTO_CUSTO'
  | 'NORMA_TECNICA'
  | 'SOLDAGEM_MATERIAIS'
  | 'PINTURA_END'
  | 'DATABOOK_QUALIDADE'
  | 'DESVIO_ACEITO';

export type RecurringCardStatus = 'RASCUNHO' | 'HOMOLOGADO' | 'OBSOLETO';

export type AiProviderMode =
  | 'DETERMINISTIC_ONLY'
  | 'AZURE_OPENAI'
  | 'COPILOT_STUDIO'
  | 'GEMINI'
  | 'OPENAI_COMPATIBLE';

export type AiAuthMode =
  | 'none'
  | 'api_key'
  | 'entra_client_credentials'
  | 'direct_line_secret';

export type ApiConnectorType = 'GENERIC_REST' | 'MICROSOFT_SHAREPOINT_GRAPH';

export interface KnowledgeFolder {
  id: string;
  name: string;
  path: string;
  parentId: string | null;
  sourceGroup: string;
  precedenceRank: number;
  description: string;
  documentCount: number;
  createdAt: string;
}

export interface ProjectFolderNode {
  id: string;
  projectId: string;
  folderCode: ProjectFolderCode;
  displayName: string;
  targetModule: string;
  s3Prefix: string;
  sortOrder: number;
  docCount: number;
  createdAt: string;
}

export interface StandardClause {
  id: string;
  documentId: string;
  docCode: string;
  docVersion: string;
  section: string;
  clauseNumber: string;
  title: string;
  text: string;
  page: number;
  anchorId: string;
  obligation: ObligationLevel;
  citedCodes: string[];
  unitsFound: string[];
  numericSpecs: string[];
}

export interface NormDocument {
  id: string;
  folderId: string;
  projectId?: string | null;
  projectFolderCode?: ProjectFolderCode | null;
  revisionLabel?: string;
  code: string;
  title: string;
  version: string;
  sourceGroup: string;
  sourceType: SourceOriginType;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  validity: DocValidityStatus;
  indexStatus: 'indexado' | 'processando' | 'erro';
  sha256: string;
  isReference: boolean;
  publishedAt: string;
  updatedAt: string;
  clauseCount: number;
  description: string;
  hasFile: boolean;
}

export interface PrecedenceRule {
  rank: number;
  sourceGroup: string;
  label: string;
  description: string;
}

export interface MonitoredSite {
  id: string;
  name: string;
  url: string;
  sourceGroup: string;
  scheduleCron: string;
  lastCheckedAt: string | null;
  lastStatus: 'ok' | 'alterado' | 'erro' | 'pendente';
  lastHash: string | null;
  lastHttpCode: number | null;
  lastMessage: string;
  enabled: boolean;
}

export interface SiteCrawlLog {
  id: string;
  siteId: string;
  checkedAt: string;
  httpCode: number | null;
  sha256: string | null;
  changed: boolean;
  message: string;
}

export interface ApiConnector {
  id: string;
  name: string;
  connectorType: ApiConnectorType;
  baseUrl: string;
  authType: 'none' | 'bearer' | 'api_key' | 'basic';
  authHeaderName: string;
  hasCredential: boolean;
  hasClientSecret?: boolean;
  tenantId?: string;
  clientId?: string;
  siteId?: string;
  driveFolderPath?: string;
  jsonPathItems: string;
  sourceGroup: string;
  scheduleCron: string;
  healthStatus: 'saudavel' | 'degradado' | 'offline' | 'desconhecido';
  lastSyncAt: string | null;
  lastItemCount: number;
  lastMessage: string;
  enabled: boolean;
}

export interface PlatformAlert {
  id: string;
  kind: 'nova_revisao' | 'site_alterado' | 'api_sync' | 'suspect_link' | 'moc_pendente' | 'recorrente';
  severity: 'alta' | 'media' | 'baixa';
  title: string;
  detail: string;
  refCode: string;
  read: boolean;
  createdAt: string;
}

export interface ProjectSummary {
  id: string;
  code: string;
  name: string;
  clientName: string;
  salesOwner: string;
  commercialValue: number;
  currency: string;
  contractedDeadline: string;
  contractDurationYears: number;
  folderPrefixS3: string;
  statusPrazo: DeadlineStatus;
  revisionsCount: number;
  aiProviderOverrideId: string | null;
  field: string;
  wellName: string;
  operator: string;
  waterDepthM: number;
  pressurePsi: number;
  serviceClass: string;
  currentStage: LifecycleStageNumber;
  activeBaselineId: string | null;
  activeBaselineName: string | null;
  linkedGroups: string[];
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface CommercialBaseline {
  id: string;
  projectId: string;
  gateNumber: 2 | 3;
  versionLabel: string;
  offeredValue: number;
  currency: string;
  negotiatedDeadline: string;
  contractedDeadlineDays: number;
  promisedScope: string;
  technicalScopeSummary: string;
  hiddenCosts: string[];
  scheduleConflicts: string[];
  proposalQualifications: string[];
  isFrozen: boolean;
  snapshotHash: string | null;
  signedBy: string | null;
  signedRole: string | null;
  signedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RevisionImpactAssessment {
  id: string;
  projectId: string;
  yearNumber: number;
  revisionLabel: string;
  documentId: string | null;
  previousDocId: string | null;
  baselineDocId: string | null;
  baselineId: string | null;
  impactoTecnico: string;
  impactoPrazoDias: number;
  impactoFinanceiroEstimado: number;
  currency: string;
  geraAditivoContratual: boolean;
  diffVsPreviousSummary: { equal?: number; modified?: number; inserted?: number; deleted?: number };
  diffVsBaselineSummary: { equal?: number; modified?: number; inserted?: number; deleted?: number };
  linkedAddendumMocId: string | null;
  assessedBy: string;
  assessedAt: string;
}

export interface RecurringKnowledgeCard {
  id: string;
  titulo: string;
  categoria: RecurringCategory;
  clienteReferencia: string;
  normasRelacionadas: string[];
  perguntaOuClausulaGatilho: string;
  parecerValidado: string;
  impactoTipicoPrazo: string;
  impactoTipicoCusto: string;
  status: RecurringCardStatus;
  projetoOrigemId: string | null;
  origemTipo: string;
  origemRefId: string | null;
  criadoPor: string;
  aprovadoPor: string | null;
  aprovadoAt: string | null;
  vezesReutilizado: number;
  similarityScore?: number;
  createdAt: string;
  updatedAt: string;
}

export interface RecurringMatchAlert {
  cardId: string;
  titulo: string;
  categoria: RecurringCategory;
  parecerValidado: string;
  impactoTipicoPrazo: string;
  impactoTipicoCusto: string;
  vezesReutilizado: number;
  score: number;
}

export interface AiProviderConfig {
  id: string;
  name: string;
  mode: AiProviderMode;
  endpoint: string;
  deploymentName: string;
  embeddingDeploymentName: string;
  apiVersion: string;
  authMode: AiAuthMode;
  tenantId: string;
  clientId: string;
  hasApiKey: boolean;
  hasClientSecret: boolean;
  modelName: string;
  isDefault: boolean;
  enabled: boolean;
  lastTestStatus: string;
  lastTestMessage: string;
  lastTestAt: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

export interface BomEquipment {
  id: string;
  projectId: string;
  parentId: string | null;
  code: string;
  name: string;
  discipline: string;
  criticality: RiskLevel;
  supplier: string;
  materialClass: string;
  pressureRatingPsi: number;
  status: string;
}

export interface RequirementItem {
  id: string;
  projectId: string;
  equipmentId: string | null;
  equipmentCode?: string;
  code: string;
  title: string;
  text: string;
  category: string;
  obligation: ObligationLevel;
  status: ComplianceStatus;
  qualityScore: number;
  sourceClauseId: string | null;
  sourceDocCode: string | null;
  sourceDocVersion: string | null;
  sourceClauseNumber: string | null;
  supplierClaim: string;
  verificationMethod: 'FAT' | 'SIT' | 'Inspeção' | 'Certificado' | 'Análise';
  suspectLink: boolean;
  suspectReason: string | null;
  owner: string;
  evidenceCount: number;
  mocCount: number;
  updatedAt: string;
}

export interface RequirementEvidence {
  id: string;
  requirementId: string;
  type: 'FAT' | 'SIT' | 'Certificado 3.1/3.2' | 'Proposta Técnica' | 'Laudo NACE' | 'EPS/RQPS';
  title: string;
  fileName: string;
  submittedBy: string;
  status: 'Aprovado' | 'Em Revisão' | 'Rejeitado';
  notes: string;
  submittedAt: string;
}

export interface ProjectBaseline {
  id: string;
  projectId: string;
  name: string;
  description: string;
  createdBy: string;
  createdAt: string;
  requirementCount: number;
  snapshotJson?: string;
}

export interface BaselineDiffRow {
  code: string;
  title: string;
  changeType: 'adicionado' | 'removido' | 'alterado';
  beforeText?: string;
  afterText?: string;
  beforeStatus?: string;
  afterStatus?: string;
}

export interface QualityIssue {
  kind: 'termo_vago' | 'nao_mensuravel' | 'composto' | 'mistura_unidades' | 'contradicao_numerica' | 'sem_verbo';
  severity: 'alta' | 'media' | 'baixa';
  token: string;
  message: string;
  suggestion: string;
}

export interface AuditFindingRecord {
  id: string;
  auditRunId: string;
  clauseIndex: number;
  status: ComplianceStatus;
  scoreQualidade: number;
  nivelConfianca: number;
  trechoDocumentoUsuario: string;
  pagina: number;
  ancoraId: string;
  normaReferenciaCodigo: string | null;
  normaReferenciaVersao: string | null;
  normaReferenciaClausula: string | null;
  normaReferenciaTexto: string | null;
  normaReferenciaOrigem: string | null;
  normaPrecedenciaRank: number | null;
  justificativaTecnica: string;
  sugestaoCorrecao: string;
  issues: QualityIssue[];
  recurringMatches?: RecurringMatchAlert[];
  guardrailStatus?: 'VERIFICADO' | 'REVISAO_HUMANA_OBRIGATORIA';
  decision: AuditDecisionStatus;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  linkedMocId: string | null;
  aiEnriched: boolean;
}

export interface AuditRun {
  id: string;
  projectId: string;
  documentId: string | null;
  documentName: string;
  baselineId: string | null;
  executedBy: string;
  executedAt: string;
  overallQualityScore: number;
  complianceRate: number;
  totalClauses: number;
  conformingCount: number;
  nonConformingCount: number;
  conflictCount: number;
  ambiguousCount: number;
  aiEnriched: boolean;
  aiProviderUsed?: string;
  recurringHitsCount?: number;
  findings?: AuditFindingRecord[];
}

export interface StageGateCheck {
  id: string;
  projectId: string;
  stageNumber: LifecycleStageNumber;
  label: string;
  ownerRole: string;
  required: boolean;
  completed: boolean;
  evidenceNote: string;
  updatedAt: string;
}

export interface StageOverview {
  stageNumber: LifecycleStageNumber;
  name: string;
  shortName: string;
  totalChecks: number;
  completedChecks: number;
  completionPct: number;
  checks: StageGateCheck[];
}

export interface MocRecord {
  id: string;
  projectId: string;
  recordType: DeviationRecordType;
  linkedDiffId: string | null;
  impactDays: number;
  impactValue: number;
  currency: string;
  sourceOrigin: string;
  code: string;
  title: string;
  requirementId: string | null;
  requirementCode: string | null;
  normRef: string;
  justification: string;
  mitigationPlan: string;
  riskLevel: RiskLevel;
  impactCost: string;
  impactSchedule: string;
  status: MocStatus;
  requestedBy: string;
  createdAt: string;
  updatedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  signatureHash: string | null;
  conditions: string | null;
}

export interface AuditTrailEntry {
  id: string;
  timestamp: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  beforeJson: string | null;
  afterJson: string | null;
  prevHash?: string;
  integrityHash: string;
}

export interface SearchHit {
  kind: 'clausula' | 'documento' | 'requisito' | 'equipamento' | 'moc' | 'recorrente';
  id: string;
  code: string;
  title: string;
  snippet: string;
  score: number;
  docCode?: string;
  docVersion?: string;
  page?: number;
  sourceType?: string;
  obligation?: string;
}

export interface DiffSegment {
  type: 'equal' | 'insert' | 'delete' | 'modify';
  clauseNumber: string;
  leftText: string;
  rightText: string;
  leftPage?: number;
  rightPage?: number;
  section?: string;
}

export interface ImpactGraphNode {
  id: string;
  kind: 'norma' | 'clausula' | 'requisito' | 'equipamento' | 'moc';
  label: string;
  sublabel: string;
  status: string;
  version?: string;
}

export interface ImpactGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  suspect?: boolean;
}

export type PlatformView =
  | 'projetos'
  | 'pasta_projeto'
  | 'fontes'
  | 'biblioteca'
  | 'recorrentes'
  | 'auditoria'
  | 'requisitos'
  | 'moc'
  | 'governanca';

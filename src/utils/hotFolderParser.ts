import type {
  ApiAuditResponse,
  AuditCase,
  AuditDocument,
  AuditFinding,
  HotFolderProject,
  HotFolderRole,
  SpecCheckItem,
} from '../types/audit';

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function classifyCategoryRole(categoryName: string): HotFolderRole {
  const norm = stripAccents(categoryName);
  const negotiationKeywords = [
    'negocia',
    'venda',
    'orcamento',
    'proposta',
    'comercial',
    'contrato',
    'pre',
    'base',
    'rfq',
    'cotacao',
    'fechamento',
    'anterior',
    'rev_ant',
    '01_',
  ];
  const validationKeywords = [
    'valida',
    'pedido',
    'kickoff',
    'kick-off',
    'kick_off',
    'pos',
    'tdp',
    'revisao',
    'nova',
    'atual',
    'entrega',
    'enviad',
    '02_',
    'compra',
    'po_',
  ];

  if (negotiationKeywords.some((kw) => norm.includes(kw))) {
    return 'negociacao';
  }
  if (validationKeywords.some((kw) => norm.includes(kw))) {
    return 'validacao';
  }
  return 'apoio';
}

export function getRoleLabel(role: HotFolderRole): string {
  if (role === 'negociacao') return 'Negociação / Venda';
  if (role === 'validacao') return 'Validação do Pedido';
  return 'Apoio / Referência';
}

export function sanitizePathSegment(segment: string): string {
  const raw = segment.replace(/\0/g, '').trim();
  if (!raw || /^\.+$/.test(raw)) {
    return '';
  }
  const cleaned = raw
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\.\.+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  if (!cleaned || /^_+$/.test(cleaned)) {
    return '';
  }
  return cleaned.slice(0, 120);
}

export function extractProjectHints(folderName: string): {
  displayName: string;
  poCodeHint: string;
  tdpCodeHint: string;
} {
  const poMatch = folderName.match(/(PO[-_\s]?\d{6,})/i);
  const poCodeHint = poMatch
    ? poMatch[1].toUpperCase().replace(/[\s_]+/g, '-').replace(/^PO(\d)/, 'PO-$1')
    : `PO-${folderName.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 10) || 'NOVO'}`;

  const suffixDigits = poCodeHint.replace(/\D/g, '').slice(-4);
  const revMatch = folderName.match(/rev[-_\s]?(\d{1,2})/i);
  const revSuffix = revMatch ? `-REV${revMatch[1].padStart(2, '0')}` : '';
  const tdpCodeHint = suffixDigits ? `TDP-${suffixDigits}${revSuffix}` : `TDP${revSuffix || '-01'}`;

  const withoutPo = poMatch ? folderName.replace(poMatch[0], '') : folderName;
  const cleanedDisplay = withoutPo
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    displayName: cleanedDisplay || folderName,
    poCodeHint,
    tdpCodeHint,
  };
}

export function computeFolderFingerprint(
  files: Array<{ relativePath: string; size: number; updatedAt: string }>
): string {
  const canonical = files
    .map((f) => `${f.relativePath}:${f.size}:${f.updatedAt}`)
    .sort()
    .join('|');

  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fp-${(hash >>> 0).toString(16).padStart(8, '0')}-${files.length}`;
}

export function getHotFolderProjectSyncState(
  project: HotFolderProject,
  existingCases: AuditCase[]
): { status: 'pendente' | 'atualizada' | 'analisada'; linkedCaseId?: string } {
  const match = existingCases.find(
    (c) =>
      (c.hotFolderName && c.hotFolderName === project.folderName) ||
      c.poCode.toUpperCase() === project.poCodeHint.toUpperCase()
  );
  if (!match) {
    return { status: 'pendente' };
  }
  if (match.hotFolderFingerprint && match.hotFolderFingerprint !== project.fingerprint) {
    return { status: 'atualizada', linkedCaseId: match.id };
  }
  return { status: 'analisada', linkedCaseId: match.id };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export interface BuildAuditCaseParams {
  poCode: string;
  costCenter?: string;
  tdpCode?: string;
  title: string;
  clientName: string;
  endClient?: string;
  norms: string[];
  previousRevLabel?: string;
  currentRevLabel?: string;
  baseDocs: Array<{ name: string; category: string; excerpt?: string; pages?: number }>;
  newRevDocs: Array<{ name: string; category: string; excerpt?: string; pages?: number }>;
  supportDocs?: Array<{ name: string; category: string; excerpt?: string; pages?: number }>;
  payload: ApiAuditResponse;
  hotFolderName?: string;
  hotFolderFingerprint?: string;
}

export function buildAuditCaseFromAnalysis(params: BuildAuditCaseParams): AuditCase {
  const todayIso = new Date().toISOString().slice(0, 10);
  const deadlineIso = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const caseId = `po-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const documents: AuditDocument[] = [
    ...params.baseDocs.map((d, i) => ({
      id: `${caseId}-b-${i}`,
      name: d.name,
      category: d.category,
      phase: 'base' as const,
      bucket: 'obsoleto' as const,
      pnRef: 'Negociação',
      revision: params.previousRevLabel || 'Venda',
      receivedAt: todayIso,
      pages: d.pages || 1,
      status: 'obsoleto' as const,
      refCode: `NEG-${String(i + 1).padStart(2, '0')}`,
      excerpt: d.excerpt || 'Documento da pasta de negociação/venda.',
    })),
    ...params.newRevDocs.map((d, i) => ({
      id: `${caseId}-n-${i}`,
      name: d.name,
      category: d.category,
      phase: 'nova_revisao' as const,
      bucket: 'vigente' as const,
      pnRef: 'Validação',
      revision: params.currentRevLabel || 'Pedido',
      receivedAt: todayIso,
      pages: d.pages || 1,
      status: 'alterado' as const,
      refCode: `VAL-${String(i + 1).padStart(2, '0')}`,
      excerpt: d.excerpt || 'Documento recebido na validação do pedido.',
    })),
    ...(params.supportDocs || []).map((d, i) => ({
      id: `${caseId}-s-${i}`,
      name: d.name,
      category: d.category,
      phase: 'nova_revisao' as const,
      bucket: 'referencia' as const,
      pnRef: 'Apoio',
      revision: 'Ref.',
      receivedAt: todayIso,
      pages: d.pages || 1,
      status: 'fora_escopo' as const,
      refCode: `REF-${String(i + 1).padStart(2, '0')}`,
      excerpt: d.excerpt || 'Documento de apoio/referência da pasta do projeto.',
    })),
    ...(params.payload.missingDocuments || []).map((md, i) => ({
      id: `${caseId}-m-${i}`,
      name: md.name,
      category: md.category,
      phase: 'nova_revisao' as const,
      bucket: 'faltante' as const,
      pnRef: md.pnRef,
      revision: 'Pendente',
      receivedAt: '',
      pages: 0,
      status: 'faltante' as const,
      refCode: `FLT-${String(i + 1).padStart(2, '0')}`,
      excerpt: md.reason,
    })),
  ];

  const findings: AuditFinding[] = (params.payload.findings || []).map((f, i) => {
    const prefix =
      f.recordKind === 'TQ'
        ? 'TQ'
        : f.recordKind === 'RNC'
          ? 'RNC'
          : f.recordKind === 'Adicional'
            ? 'ADD'
            : 'ALR';
    return {
      id: `${caseId}-f-${i}`,
      type: f.type,
      category: f.category,
      recordKind: f.recordKind,
      recordCode: `${prefix}-${String(i + 1).padStart(3, '0')}`,
      severity: f.severity,
      pnRef: f.pnRef || 'Geral',
      clauseRef: f.clauseRef,
      title: f.title,
      description: f.description,
      beforeText: f.beforeText,
      afterText: f.afterText,
      specRule: f.specRule,
      scopeImpact: Boolean(f.scopeImpact),
      owner: f.owner,
      ownerName: `Equipe ${f.owner}`,
      dueDate: deadlineIso,
      resolved: f.type === 'conforme',
      auditNote: '',
    };
  });

  const specChecks: SpecCheckItem[] = (params.payload.specChecks || []).map((sp, i) => ({
    id: `${caseId}-sp-${i}`,
    requirement: sp.requirement,
    normRef: sp.normRef,
    category: sp.category,
    status: sp.status,
    evidence: sp.evidence,
    owner: sp.owner,
  }));

  return {
    id: caseId,
    poCode: params.poCode.trim(),
    costCenter: params.costCenter?.trim() || 'CC-NOVO',
    tdpCode: params.tdpCode?.trim() || `TDP-${params.poCode.trim().slice(-4)}`,
    previousRevLabel: params.previousRevLabel || 'Negociação / Venda',
    currentRevLabel: params.currentRevLabel || 'Validação / Pedido',
    title: params.title.trim(),
    clientName: params.clientName.trim(),
    endClient: params.endClient?.trim() || 'A confirmar',
    segment: 'Análise via pasta quente',
    norms: params.norms.length > 0 ? params.norms : ['Normas da Pasta de Consulta'],
    contractValue: 0,
    receivedAt: todayIso,
    reviewDeadline: deadlineIso,
    auditedAt: todayIso,
    analystName: 'Análise automática IA',
    source: 'ia',
    hotFolderName: params.hotFolderName,
    hotFolderFingerprint: params.hotFolderFingerprint,
    summary: params.payload.summary,
    documents,
    findings,
    specChecks,
    tdpRows: [],
    bomItems: [],
  };
}

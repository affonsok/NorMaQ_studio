import type {
  AuditCase,
  AuditFinding,
  BomItem,
  ChangeCategory,
  DealStatus,
  OwnerRole,
  RecordKind,
  Severity,
} from '../types/audit';

export interface CaseMetrics {
  status: DealStatus;
  conformityPct: number;
  totalFindings: number;
  openActionItems: number;
  resolvedActionItems: number;
  divergentCount: number;
  newCount: number;
  missingCount: number;
  conformCount: number;
  criticalOpenCount: number;
  missingDocsCount: number;
  obsoleteInActiveCount: number;
  duplicateDocsCount: number;
  outOfScopeDocsCount: number;
  scopeAdditionalsCount: number;
  totalBomWeightKg: number;
  importedItemsCount: number;
  specsPassed: number;
  specsTotal: number;
}

export function calcBomItemUnitWeightKg(item: Pick<BomItem, 'unitVolumeDm3' | 'densityKgDm3'>): number {
  return Number((item.unitVolumeDm3 * item.densityKgDm3).toFixed(2));
}

export function calcBomItemTotalWeightKg(
  item: Pick<BomItem, 'unitVolumeDm3' | 'densityKgDm3' | 'quantity'>
): number {
  return Number((item.unitVolumeDm3 * item.densityKgDm3 * item.quantity).toFixed(1));
}

export function getCaseMetrics(auditCase: AuditCase): CaseMetrics {
  const findings = auditCase.findings;
  const actionable = findings.filter((f) => f.type !== 'conforme');
  const openActionable = actionable.filter((f) => !f.resolved);
  const resolvedActionable = actionable.filter((f) => f.resolved);

  const divergentCount = findings.filter((f) => f.type === 'divergente' && !f.resolved).length;
  const newCount = findings.filter((f) => f.type === 'novo' && !f.resolved).length;
  const missingCount = findings.filter((f) => f.type === 'faltante' && !f.resolved).length;
  const conformCount = findings.filter((f) => f.type === 'conforme' || f.resolved).length;
  const criticalOpenCount = openActionable.filter((f) => f.severity === 'critica').length;
  const scopeAdditionalsCount = openActionable.filter((f) => f.scopeImpact).length;

  const missingDocsCount = auditCase.documents.filter((d) => d.status === 'faltante').length;
  const obsoleteInActiveCount = auditCase.documents.filter(
    (d) => d.phase === 'nova_revisao' && d.status === 'obsoleto'
  ).length;
  const duplicateDocsCount = auditCase.documents.filter((d) => d.status === 'duplicado').length;
  const outOfScopeDocsCount = auditCase.documents.filter((d) => d.status === 'fora_escopo').length;

  const totalBomWeightKg = Number(
    auditCase.bomItems.reduce((sum, item) => sum + calcBomItemTotalWeightKg(item), 0).toFixed(1)
  );
  const importedItemsCount = auditCase.bomItems.filter((i) => i.origin === 'Importado').length;

  const specsTotal = auditCase.specChecks.length;
  const specsPassed = auditCase.specChecks.filter((s) => s.status === 'atendido').length;

  const totalCheckpoints = findings.length + specsTotal;
  const resolvedCheckpoints = conformCount + specsPassed;
  const conformityPct =
    totalCheckpoints === 0 ? 100 : Math.round((resolvedCheckpoints / totalCheckpoints) * 100);

  let status: DealStatus = 'conforme';
  if (criticalOpenCount > 0 || missingCount > 0 || openActionable.some((f) => f.severity === 'alta')) {
    status = 'nao_conforme';
  } else if (openActionable.length > 0 || specsPassed < specsTotal) {
    status = 'atencao';
  }

  return {
    status,
    conformityPct,
    totalFindings: findings.length,
    openActionItems: openActionable.length,
    resolvedActionItems: resolvedActionable.length,
    divergentCount,
    newCount,
    missingCount,
    conformCount,
    criticalOpenCount,
    missingDocsCount,
    obsoleteInActiveCount,
    duplicateDocsCount,
    outOfScopeDocsCount,
    scopeAdditionalsCount,
    totalBomWeightKg,
    importedItemsCount,
    specsPassed,
    specsTotal,
  };
}

export function getDaysUntilDeadline(deadlineIso: string, referenceIso = '2026-12-18'): number {
  const start = new Date(`${referenceIso}T00:00:00Z`).getTime();
  const end = new Date(`${deadlineIso}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.round((end - start) / 86400000);
}

export interface PortfolioSummary {
  totalCases: number;
  nonConformCases: number;
  attentionCases: number;
  conformCases: number;
  totalOpenActions: number;
  totalCriticalActions: number;
  totalScopeAdditionals: number;
  totalMissingDocs: number;
  totalBomWeightKg: number;
  totalImportedMaterials: number;
  urgentDeadlinesCount: number;
  avgConformityPct: number;
  byOwner: Record<OwnerRole, number>;
}

const OWNER_ROLES: OwnerRole[] = [
  'Gestor de Projeto',
  'Custos / Contratos',
  'Qualidade',
  'Soldagem',
  'Pintura',
  'Fabricação',
  'Doc Control',
  'Cliente',
];

export function getPortfolioSummary(cases: AuditCase[]): PortfolioSummary {
  const byOwner: Record<OwnerRole, number> = {
    'Gestor de Projeto': 0,
    'Custos / Contratos': 0,
    Qualidade: 0,
    Soldagem: 0,
    Pintura: 0,
    Fabricação: 0,
    'Doc Control': 0,
    Cliente: 0,
  };

  let nonConformCases = 0;
  let attentionCases = 0;
  let conformCases = 0;
  let totalOpenActions = 0;
  let totalCriticalActions = 0;
  let totalScopeAdditionals = 0;
  let totalMissingDocs = 0;
  let totalBomWeightKg = 0;
  let totalImportedMaterials = 0;
  let urgentDeadlinesCount = 0;
  let sumConformity = 0;

  for (const c of cases) {
    const m = getCaseMetrics(c);
    sumConformity += m.conformityPct;
    totalOpenActions += m.openActionItems;
    totalCriticalActions += m.criticalOpenCount;
    totalScopeAdditionals += m.scopeAdditionalsCount;
    totalMissingDocs += m.missingDocsCount;
    totalBomWeightKg += m.totalBomWeightKg;
    totalImportedMaterials += m.importedItemsCount;

    if (m.openActionItems > 0 && getDaysUntilDeadline(c.reviewDeadline) <= 3) {
      urgentDeadlinesCount += 1;
    }

    if (m.status === 'nao_conforme') {
      nonConformCases += 1;
    } else if (m.status === 'atencao') {
      attentionCases += 1;
    } else {
      conformCases += 1;
    }

    for (const f of c.findings) {
      if (f.type !== 'conforme' && !f.resolved && OWNER_ROLES.includes(f.owner)) {
        byOwner[f.owner] += 1;
      }
    }
  }

  return {
    totalCases: cases.length,
    nonConformCases,
    attentionCases,
    conformCases,
    totalOpenActions,
    totalCriticalActions,
    totalScopeAdditionals,
    totalMissingDocs,
    totalBomWeightKg: Number(totalBomWeightKg.toFixed(1)),
    totalImportedMaterials,
    urgentDeadlinesCount,
    avgConformityPct: cases.length === 0 ? 0 : Math.round(sumConformity / cases.length),
    byOwner,
  };
}

export function formatCurrencyBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatNumberBR(value: number, decimals = 0): string {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatDateBR(isoDate: string): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function getStatusLabel(status: DealStatus): string {
  switch (status) {
    case 'nao_conforme':
      return 'Divergente';
    case 'atencao':
      return 'Com ressalvas';
    case 'conforme':
      return 'Liberado';
  }
}

export function getFindingTypeLabel(type: AuditFinding['type']): string {
  switch (type) {
    case 'divergente':
      return 'Alterado na revisão';
    case 'novo':
      return 'Novo requisito';
    case 'faltante':
      return 'Documento / dado faltante';
    case 'conforme':
      return 'Conforme';
  }
}

export function getCategoryLabel(category: ChangeCategory): string {
  switch (category) {
    case 'material':
      return 'Material';
    case 'norma':
      return 'Norma';
    case 'dimensao':
      return 'Dimensão / Tolerância';
    case 'quantidade':
      return 'Quantidade';
    case 'peso':
      return 'Peso';
    case 'cor_pintura':
      return 'Cor / Pintura';
    case 'ensaio':
      return 'Ensaios';
    case 'documento':
      return 'Documentação';
  }
}

export function getSeverityLabel(severity: Severity): string {
  switch (severity) {
    case 'critica':
      return 'Crítica';
    case 'alta':
      return 'Alta';
    case 'media':
      return 'Média';
    case 'baixa':
      return 'Baixa';
  }
}

export function gerarEmailRevisaoTdp(auditCase: AuditCase): string {
  const pending = auditCase.findings.filter((f) => f.type !== 'conforme' && !f.resolved);
  const recipients = Array.from(new Set(pending.map((f) => f.owner))).join(', ');

  const lines = [
    `Assunto: [${auditCase.poCode}] Análise ${auditCase.tdpCode} (${auditCase.previousRevLabel} → ${auditCase.currentRevLabel}) — ${auditCase.clientName}`,
    `Para: ${recipients || 'Gestor de Projeto, Doc Control'}`,
    `Prazo de retorno (janela de 3 dias): ${formatDateBR(auditCase.reviewDeadline)}`,
    '',
    'Olá pessoal,',
    '',
    `Concluí a análise técnica da ${auditCase.currentRevLabel} referente à ${auditCase.poCode} (${auditCase.title} — ${auditCase.costCenter}).`,
    `Abaixo estão as alterações e pendências identificadas frente à ${auditCase.previousRevLabel}:`,
    '',
  ];

  if (pending.length === 0) {
    lines.push('Nenhuma divergência pendente. Documentos aptos para liberação e postagem no sistema.');
  } else {
    pending.forEach((f, idx) => {
      lines.push(
        `${idx + 1}. [${f.recordCode} · ${f.recordKind}] ${f.pnRef} — ${f.title}`,
        `   Anterior: ${f.beforeText}`,
        `   Atual: ${f.afterText}`,
        `   Ação / Responsável: ${f.owner}${f.scopeImpact ? ' (GERA ADICIONAL DE ESCOPO)' : ''}${f.leadTimeImpact ? ` · Prazo: ${f.leadTimeImpact}` : ''}${f.costImpactEstimate ? ` · Impacto est.: ${f.costImpactEstimate}` : ''}`,
        ''
      );
    });
  }

  const missing = auditCase.documents.filter((d) => d.status === 'faltante');
  if (missing.length > 0) {
    lines.push('Documentos pendentes para envio via TQ:');
    missing.forEach((d) => lines.push(`- ${d.name} (${d.pnRef})`));
    lines.push('');
  }

  lines.push(
    'Favor validar os pontos acima antes da postagem definitiva no sistema do cliente e emissão das OCs.',
    '',
    'Atenciosamente,',
    `${auditCase.analystName} — Gestão de Materiais · Tequali`
  );

  return lines.join('\n');
}

export function gerarMensagemIndividual(auditCase: AuditCase, finding: AuditFinding): string {
  return [
    `[${finding.recordCode} · ${finding.recordKind}] ${auditCase.poCode} / ${auditCase.tdpCode}`,
    `PN: ${finding.pnRef} · Responsável: ${finding.owner} (${finding.ownerName})`,
    `Item: ${finding.title}`,
    '',
    `Anterior: ${finding.beforeText}`,
    `Atual: ${finding.afterText}`,
    '',
    finding.scopeImpact
      ? `Atenção: Impacto de escopo${finding.costImpactEstimate ? ` (${finding.costImpactEstimate})` : ''}${finding.leadTimeImpact ? ` · Lead time ${finding.leadTimeImpact}` : ''}.`
      : `Referência: ${finding.specRule}`,
    `Retorno esperado até: ${formatDateBR(finding.dueDate)}`,
  ].join('\n');
}

export function buildCsvContent(headers: string[], rows: Array<Array<string | number | boolean>>): string {
  const escape = (val: string | number | boolean) => {
    const str = String(val ?? '');
    if (str.includes(';') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return [headers.map(escape).join(';'), ...rows.map((r) => r.map(escape).join(';'))].join('\n');
}

export interface FlattenedActionItem {
  caseId: string;
  poCode: string;
  tdpCode: string;
  clientName: string;
  finding: AuditFinding;
}

const SEVERITY_RANK: Record<Severity, number> = {
  critica: 0,
  alta: 1,
  media: 2,
  baixa: 3,
};

export function collectActionItems(
  cases: AuditCase[],
  filters: {
    owner?: OwnerRole | 'todos';
    kind?: RecordKind | 'todos';
    severity?: Severity | 'todas';
    state?: 'pendentes' | 'resolvidos' | 'todos';
    query?: string;
  } = {}
): FlattenedActionItem[] {
  const {
    owner = 'todos',
    kind = 'todos',
    severity = 'todas',
    state = 'pendentes',
    query = '',
  } = filters;
  const q = query.trim().toLowerCase();

  const items: FlattenedActionItem[] = [];
  for (const c of cases) {
    for (const f of c.findings) {
      if (f.type === 'conforme') continue;
      if (state === 'pendentes' && f.resolved) continue;
      if (state === 'resolvidos' && !f.resolved) continue;
      if (owner !== 'todos' && f.owner !== owner) continue;
      if (kind !== 'todos' && f.recordKind !== kind) continue;
      if (severity !== 'todas' && f.severity !== severity) continue;
      if (q) {
        const hay = `${c.poCode} ${c.tdpCode} ${c.clientName} ${f.recordCode} ${f.pnRef} ${f.title} ${f.owner}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      items.push({
        caseId: c.id,
        poCode: c.poCode,
        tdpCode: c.tdpCode,
        clientName: c.clientName,
        finding: f,
      });
    }
  }

  return items.sort((a, b) => {
    if (a.finding.resolved !== b.finding.resolved) return a.finding.resolved ? 1 : -1;
    const sevDiff = SEVERITY_RANK[a.finding.severity] - SEVERITY_RANK[b.finding.severity];
    if (sevDiff !== 0) return sevDiff;
    return a.finding.dueDate.localeCompare(b.finding.dueDate);
  });
}

export function validateNewAuditInput(input: {
  poCode: string;
  title: string;
  clientName: string;
  baseDocs: Array<{ text: string; dataBase64?: string }>;
  newRevDocs: Array<{ text: string; dataBase64?: string }>;
}): string[] {
  const errors: string[] = [];
  if (input.poCode.trim().length < 3) {
    errors.push('Informe o número da P.O. (Purchase Order).');
  }
  if (input.title.trim().length < 4) {
    errors.push('Informe o título do equipamento ou projeto.');
  }
  if (input.clientName.trim().length < 2) {
    errors.push('Informe o nome do cliente (ex.: Baker Hughes).');
  }
  if (!input.baseDocs.some((d) => d.text.trim().length > 0 || Boolean(d.dataBase64))) {
    errors.push('Envie pelo menos um documento ou texto da revisão anterior / pré-contrato.');
  }
  if (!input.newRevDocs.some((d) => d.text.trim().length > 0 || Boolean(d.dataBase64))) {
    errors.push('Envie pelo menos um documento ou texto da nova revisão recebida.');
  }
  return errors;
}

export function filterCases(
  cases: AuditCase[],
  filters: { status?: DealStatus | 'todos'; query?: string }
): AuditCase[] {
  const statusFilter = filters.status ?? 'todos';
  const q = (filters.query ?? '').trim().toLowerCase();

  return cases.filter((c) => {
    if (statusFilter !== 'todos' && getCaseMetrics(c).status !== statusFilter) return false;
    if (q) {
      const hay = `${c.poCode} ${c.tdpCode} ${c.costCenter} ${c.title} ${c.clientName} ${c.endClient}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

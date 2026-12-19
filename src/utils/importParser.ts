import type {
  AuditCase,
  AuditFinding,
  BomItem,
  ChangeCategory,
  FindingType,
  ImportApplyPayload,
  ImportApplyStats,
  ImportedBomDraft,
  ImportedFindingDraft,
  ImportedTdpDraft,
  ImportEntityKind,
  MaterialCatalogItem,
  MaterialOrigin,
  OwnerRole,
  ParsedImportPayload,
  ParsedImportSheetSummary,
  RecordKind,
  Severity,
  TdpRow,
  TdpRowStatus,
} from '../types/audit';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeImportString(value: unknown, maxLen = 400): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, maxLen);
}

export function normalizeHeader(raw: string): string {
  return sanitizeImportString(raw, 120)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseBrazilianNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : fallback;
  }
  const original = sanitizeImportString(raw, 60);
  const hasMassOrCurrency = /\b(kg|ton|t)\b/i.test(original) && !/dm[3³]/i.test(original);
  const str = original
    .replace(/R\$/gi, '')
    .replace(/kg\/dm3|kg\/dm³|dm3|dm³|kg|mm|dias|d/gi, '')
    .replace(/\s+/g, '');
  if (!str) return fallback;

  // Formato brasileiro com milhar e decimal: 1.250,75 -> 1250.75
  let normalized = str;
  if (str.includes(',') && str.includes('.')) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      normalized = str.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = str.replace(/,/g, '');
    }
  } else if (str.includes(',')) {
    normalized = str.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3}){2,}$/.test(str)) {
    // Múltiplos pontos indicam separador de milhar (ex.: 1.250.000)
    normalized = str.replace(/\./g, '');
  } else if (hasMassOrCurrency && /^\d{1,3}\.\d{3}$/.test(str)) {
    // Massa em kg com ponto e 3 dígitos (ex.: "9.120 kg") -> 9120
    normalized = str.replace(/\./g, '');
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function parseBooleanFlag(raw: unknown, fallback = false): boolean {
  if (typeof raw === 'boolean') return raw;
  const norm = normalizeHeader(String(raw ?? ''));
  if (['sim', 'yes', 'true', '1', 'x', 'ok', 'postado', 'adicional'].includes(norm)) return true;
  if (['nao', 'no', 'false', '0', 'pendente'].includes(norm)) return false;
  return fallback;
}

export function normalizeDateString(raw: unknown, fallback?: string): string {
  const today = fallback || new Date().toISOString().slice(0, 10);
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const str = sanitizeImportString(raw, 40);
  if (!str) return today;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const brMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (brMatch) {
    const [, d, m, y] = brMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return today;
}

function normalizeOrigin(raw: unknown): MaterialOrigin {
  const norm = normalizeHeader(String(raw ?? ''));
  if (norm.startsWith('imp')) return 'Importado';
  return 'Nacional';
}

function normalizeOcStatus(raw: unknown): BomItem['ocStatus'] {
  const norm = normalizeHeader(String(raw ?? ''));
  if (norm.includes('comp') || norm.includes('emit')) return 'Comprado';
  if (norm.includes('cota') || norm.includes('orc')) return 'Cotação';
  if (norm.includes('revis')) return 'Revisar OC';
  return 'Pendente';
}

function normalizeRecordKind(raw: unknown): RecordKind {
  const norm = normalizeHeader(String(raw ?? ''));
  if (norm.includes('rnc') || norm.includes('nao conf')) return 'RNC';
  if (norm.includes('adic') || norm.includes('add') || norm.includes('escop')) return 'Adicional';
  if (norm.includes('alert') || norm.includes('aviso')) return 'Alerta';
  return 'TQ';
}

function normalizeSeverity(raw: unknown): Severity {
  const norm = normalizeHeader(String(raw ?? ''));
  if (norm.includes('crit')) return 'critica';
  if (norm.includes('alt')) return 'alta';
  if (norm.includes('baix')) return 'baixa';
  return 'media';
}

function normalizeFindingType(raw: unknown): FindingType {
  const norm = normalizeHeader(String(raw ?? ''));
  if (norm.includes('nov')) return 'novo';
  if (norm.includes('falt') || norm.includes('aus')) return 'faltante';
  if (norm.includes('conf') && !norm.includes('nao')) return 'conforme';
  return 'divergente';
}

function normalizeChangeCategory(raw: unknown): ChangeCategory {
  const norm = normalizeHeader(String(raw ?? ''));
  if (norm.includes('norm')) return 'norma';
  if (norm.includes('dim') || norm.includes('tol')) return 'dimensao';
  if (norm.includes('qtd') || norm.includes('quant')) return 'quantidade';
  if (norm.includes('peso') || norm.includes('mass')) return 'peso';
  if (norm.includes('cor') || norm.includes('pint')) return 'cor_pintura';
  if (norm.includes('ensaio') || norm.includes('charpy') || norm.includes('pmi') || norm.includes('ut')) return 'ensaio';
  if (norm.includes('doc')) return 'documento';
  return 'material';
}

function normalizeOwnerRole(raw: unknown): OwnerRole {
  const norm = normalizeHeader(String(raw ?? ''));
  if (norm.includes('custo') || norm.includes('contrat') || norm.includes('comerc')) return 'Custos / Contratos';
  if (norm.includes('qualid') || norm.includes('insp')) return 'Qualidade';
  if (norm.includes('sold')) return 'Soldagem';
  if (norm.includes('pint')) return 'Pintura';
  if (norm.includes('fabr') || norm.includes('caldeir')) return 'Fabricação';
  if (norm.includes('doc') || norm.includes('eclick') || norm.includes('ctrl')) return 'Doc Control';
  if (norm.includes('client')) return 'Cliente';
  return 'Gestor de Projeto';
}

function normalizeTdpStatus(raw: unknown): TdpRowStatus {
  const norm = normalizeHeader(String(raw ?? ''));
  if (norm.includes('lib')) return 'Liberado';
  if (norm.includes('tq') || norm.includes('aguard')) return 'Aguardando TQ';
  if (norm.includes('adic') || norm.includes('escop')) return 'Adicional de escopo';
  if (norm.includes('obsol')) return 'Obsoleto';
  return 'Em análise';
}

export function detectCsvDelimiter(csvText: string): string {
  const firstLine = csvText.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  const count = (ch: string) => firstLine.split(ch).length - 1;
  if (count(';') >= count(',') && count(';') >= count('\t') && count(';') > 0) return ';';
  if (count('\t') > count(',')) return '\t';
  return ',';
}

export function parseCsvRows(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(cleaned);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (ch === '"') {
      if (inQuotes && next === '"') {
        field += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(field.trim());
      field = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export function detectEntityKindFromHeaders(
  headers: string[],
  sourceName = ''
): ImportEntityKind | null {
  const normSource = normalizeHeader(sourceName);
  const normHeaders = headers.map(normalizeHeader);
  const joined = ` ${normHeaders.join(' | ')} `;

  const hasAny = (tokens: string[]) => tokens.some((t) => joined.includes(t));

  // Score by headers + sheet/section hints
  const scores: Record<ImportEntityKind, number> = {
    catalog: 0,
    bom: 0,
    finding: 0,
    tdp: 0,
  };

  if (normSource.includes('catalogo') || normSource.includes('catalog') || normSource.includes('tabela nm')) {
    scores.catalog += 5;
  }
  if (normSource.includes('bom') || normSource.includes('materiais') || normSource.includes('lista de material')) {
    scores.bom += 5;
  }
  if (normSource.includes('tq') || normSource.includes('rnc') || normSource.includes('adicion') || normSource.includes('pendencia')) {
    scores.finding += 5;
  }
  if (normSource.includes('tdp') || normSource.includes('controle de revis') || normSource.includes('eclick')) {
    scores.tdp += 5;
  }

  if (hasAny(['recordcode', 'codigo tq', 'codigo rnc', 'severidade', 'clausula', 'impacto custo', 'impacto prazo', 'record kind', 'nota auditoria'])) {
    scores.finding += 4;
  }
  if (hasAny(['tipo']) && hasAny(['setor', 'responsavel', 'prazo', 'titulo'])) {
    scores.finding += 3;
  }
  if (hasAny(['rev anterior', 'revisao anterior', 'rev atual', 'revisao atual', 'peso ant', 'peso atual', 'postado', 'e click', 'eclick'])) {
    scores.tdp += 4;
  }
  if (hasAny(['equipamento', 'pn']) && hasAny(['prazo limite', 'recebido em', 'status tdp'])) {
    scores.tdp += 3;
  }
  if (hasAny(['posicao', 'pos', 'volume', 'qtd', 'quantidade', 'ordem de compra', 'status oc', 'numero oc', 'oc '])) {
    scores.bom += 4;
  }
  if (hasAny(['nm', 'codigo nm', 'nm code']) && hasAny(['densidade', 'lead time medio', 'ensaios exigidos', 'classe'])) {
    scores.catalog += 4;
  }
  if (hasAny(['nm', 'codigo nm']) && !hasAny(['posicao', 'volume', 'qtd', 'quantidade', 'oc'])) {
    scores.catalog += 2;
  }

  const ranked = (Object.entries(scores) as Array<[ImportEntityKind, number]>).sort(
    (a, b) => b[1] - a[1]
  );
  return ranked[0][1] >= 2 ? ranked[0][0] : null;
}

function buildRowMap(headers: string[], values: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (let i = 0; i < headers.length; i += 1) {
    const key = normalizeHeader(headers[i]);
    if (!key || UNSAFE_KEYS.has(key)) continue;
    map[key] = sanitizeImportString(values[i], 400);
  }
  return map;
}

function pickCol(row: Record<string, string>, aliases: string[]): string {
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const norm = normalizeHeader(alias);
    if (row[norm]) return row[norm];
    const match = keys.find((k) => k === norm || k.includes(norm));
    if (match && row[match]) return row[match];
  }
  return '';
}

export function classifyTableRows(
  rows: string[][],
  sourceName = 'Planilha'
): {
  detectedKind: ImportEntityKind | 'desconhecido';
  warnings: string[];
  catalogItems: MaterialCatalogItem[];
  bomItems: ImportedBomDraft[];
  findings: ImportedFindingDraft[];
  tdpRows: ImportedTdpDraft[];
} {
  const cleanRows = rows.filter((r) => r.some((cell) => sanitizeImportString(cell).length > 0));
  if (cleanRows.length < 2) {
    return {
      detectedKind: 'desconhecido',
      warnings: [`"${sourceName}" não possui cabeçalho e linhas de dados suficientes.`],
      catalogItems: [],
      bomItems: [],
      findings: [],
      tdpRows: [],
    };
  }

  // Encontra a primeira linha com ao menos 2 células preenchidas como cabeçalho
  const headerIdx = cleanRows.findIndex(
    (r) => r.filter((c) => sanitizeImportString(c).length > 0).length >= 2
  );
  if (headerIdx < 0 || headerIdx >= cleanRows.length - 1) {
    return {
      detectedKind: 'desconhecido',
      warnings: [`Cabeçalho não identificado em "${sourceName}".`],
      catalogItems: [],
      bomItems: [],
      findings: [],
      tdpRows: [],
    };
  }

  const headers = cleanRows[headerIdx];
  const dataRows = cleanRows.slice(headerIdx + 1);
  const detected = detectEntityKindFromHeaders(headers, sourceName);

  if (!detected) {
    return {
      detectedKind: 'desconhecido',
      warnings: [
        `Não foi possível classificar automaticamente "${sourceName}". Você pode clicar em "Classificar com IA" para interpretar colunas livres.`,
      ],
      catalogItems: [],
      bomItems: [],
      findings: [],
      tdpRows: [],
    };
  }

  const warnings: string[] = [];
  const catalogItems: MaterialCatalogItem[] = [];
  const bomItems: ImportedBomDraft[] = [];
  const findings: ImportedFindingDraft[] = [];
  const tdpRows: ImportedTdpDraft[] = [];

  for (const rawRow of dataRows) {
    const map = buildRowMap(headers, rawRow);

    if (detected === 'catalog') {
      const nmCode = pickCol(map, ['codigo nm', 'nm code', 'nm', 'codigo']).toUpperCase();
      if (!nmCode) continue;
      const density = Math.max(0.1, parseBrazilianNumber(pickCol(map, ['densidade', 'density', 'kg/dm3']), 7.85));
      const leadTime = Math.max(1, Math.round(parseBrazilianNumber(pickCol(map, ['lead time medio', 'lead time', 'prazo medio', 'dias']), 15)));
      catalogItems.push({
        nmCode,
        description: pickCol(map, ['descricao', 'description', 'nome', 'item']) || `Material ${nmCode}`,
        material: pickCol(map, ['material', 'especificacao', 'liga']) || 'Aço Carbono',
        materialClass: pickCol(map, ['classe material', 'classe', 'class', 'categoria']) || 'Geral',
        normRef: pickCol(map, ['norma', 'norma ref', 'norm']) || 'A confirmar',
        densityKgDm3: Number(density.toFixed(3)),
        requiredTests: pickCol(map, ['ensaios exigidos', 'ensaios', 'testes', 'required tests']) || 'Cert. 3.1',
        origin: normalizeOrigin(pickCol(map, ['origem padrao', 'origem', 'origin'])),
        avgLeadTimeDays: leadTime,
      });
    } else if (detected === 'bom') {
      const nmCode = pickCol(map, ['codigo nm', 'nm code', 'nm']).toUpperCase();
      const pn = pickCol(map, ['pn', 'part number', 'item pai', 'codigo pn']).toUpperCase() || 'PN-001';
      if (!nmCode && !pickCol(map, ['descricao', 'material'])) continue;
      const qty = Math.max(1, Math.round(parseBrazilianNumber(pickCol(map, ['quantidade', 'qtd', 'qty']), 1)));
      const vol = Math.max(0.01, parseBrazilianNumber(pickCol(map, ['volume unit', 'volume dm3', 'volume', 'vol']), 1));
      const dens = Math.max(0.1, parseBrazilianNumber(pickCol(map, ['densidade', 'dens', 'density']), 7.85));
      const lt = Math.max(0, Math.round(parseBrazilianNumber(pickCol(map, ['lead time', 'prazo', 'dias']), 15)));

      bomItems.push({
        poCode: pickCol(map, ['po', 'p o', 'pedido', 'purchase order']) || undefined,
        pn,
        drawingRef: pickCol(map, ['desenho', 'drawing', 'ref desenho']) || pn,
        position: pickCol(map, ['posicao', 'pos']) || String(bomItems.length + 1).padStart(2, '0'),
        nmCode: nmCode || `NM-IMP-${String(bomItems.length + 1).padStart(3, '0')}`,
        description: pickCol(map, ['descricao', 'description', 'nome']) || 'Item importado',
        material: pickCol(map, ['material', 'liga']) || 'A confirmar',
        materialClass: pickCol(map, ['classe material', 'classe']) || 'Geral',
        normRef: pickCol(map, ['norma', 'norma ref']) || 'A confirmar',
        dimensions: pickCol(map, ['dimensoes', 'dimensao', 'medidas', 'espessura']) || 'A confirmar',
        unitVolumeDm3: Number(vol.toFixed(3)),
        densityKgDm3: Number(dens.toFixed(3)),
        quantity: qty,
        testsRequired: pickCol(map, ['ensaios exigidos', 'ensaios', 'testes']) || 'Cert. 3.1',
        coatingOrWeld: pickCol(map, ['pintura', 'solda', 'revestimento', 'coating']) || 'Conforme desenho',
        origin: normalizeOrigin(pickCol(map, ['origem', 'origin'])),
        leadTimeDays: lt,
        ocNumber: pickCol(map, ['ordem de compra', 'numero oc', 'oc']),
        ocStatus: normalizeOcStatus(pickCol(map, ['status oc', 'situacao oc'])),
      });
    } else if (detected === 'finding') {
      const code = pickCol(map, ['codigo', 'record code', 'tq rnc', 'id']).toUpperCase();
      const title = pickCol(map, ['titulo', 'title', 'descricao curta', 'assunto', 'item']);
      if (!code && !title) continue;
      const recordKind = normalizeRecordKind(pickCol(map, ['tipo', 'record kind', 'classificacao']) || code);
      const prefix = recordKind === 'RNC' ? 'RNC' : recordKind === 'Adicional' ? 'ADD' : recordKind === 'Alerta' ? 'ALR' : 'TQ';

      findings.push({
        poCode: pickCol(map, ['po', 'p o', 'pedido']) || undefined,
        type: normalizeFindingType(pickCol(map, ['natureza', 'finding type', 'divergencia'])),
        category: normalizeChangeCategory(pickCol(map, ['categoria', 'disciplina', 'area'])),
        recordKind,
        recordCode: code || `${prefix}-IMP-${String(findings.length + 1).padStart(2, '0')}`,
        severity: normalizeSeverity(pickCol(map, ['severidade', 'criticidade', 'prioridade'])),
        pnRef: pickCol(map, ['pn', 'pn ref', 'part number', 'referencia']) || 'GERAL',
        clauseRef: pickCol(map, ['clausula', 'item norma', 'secao', 'clause']) || 'Revisão',
        title: title || `Apontamento ${code}`,
        description: pickCol(map, ['descricao', 'detalhe', 'observacao']) || title || 'Importado via planilha/documento.',
        beforeText: pickCol(map, ['antes', 'negociado', 'revisao anterior', 'before']) || 'Conforme negociação',
        afterText: pickCol(map, ['depois', 'atual', 'validacao', 'after']) || 'Conforme arquivo importado',
        specRule: pickCol(map, ['regra', 'norma', 'spec', 'criterio']) || 'Regra interna Tequali',
        scopeImpact: parseBooleanFlag(
          pickCol(map, ['impacto escopo', 'adicional escopo', 'scope impact']),
          recordKind === 'Adicional'
        ),
        costImpactEstimate: pickCol(map, ['impacto custo', 'custo', 'valor impacto']) || undefined,
        leadTimeImpact: pickCol(map, ['impacto prazo', 'prazo impacto', 'delta prazo']) || undefined,
        owner: normalizeOwnerRole(pickCol(map, ['setor', 'owner', 'area responsavel', 'equipe'])),
        ownerName: pickCol(map, ['responsavel', 'nome responsavel']) || `Equipe ${normalizeOwnerRole(pickCol(map, ['setor', 'owner']))}`,
        dueDate: normalizeDateString(pickCol(map, ['prazo', 'vencimento', 'due date', 'data limite'])),
        auditNote: pickCol(map, ['nota auditoria', 'nota', 'comentario']) || '',
      });
    } else if (detected === 'tdp') {
      const pn = pickCol(map, ['pn', 'part number', 'codigo pn', 'codigo']).toUpperCase();
      if (!pn) continue;
      const wPrev = Math.max(0, parseBrazilianNumber(pickCol(map, ['peso ant', 'peso anterior', 'weight prev']), 0));
      const wCurr = Math.max(0, parseBrazilianNumber(pickCol(map, ['peso atual', 'peso novo', 'weight curr']), wPrev));
      tdpRows.push({
        poCode: pickCol(map, ['po', 'p o', 'pedido']) || undefined,
        pn,
        equipmentName: pickCol(map, ['equipamento', 'descricao', 'nome', 'equipment']) || `Equipamento ${pn}`,
        previousRev: pickCol(map, ['rev anterior', 'revisao anterior', 'prev rev']) || 'Rev. 00',
        currentRev: pickCol(map, ['rev atual', 'revisao atual', 'curr rev']) || 'Rev. 01',
        receivedAt: normalizeDateString(pickCol(map, ['recebido em', 'data recebimento', 'received'])),
        deadlineAt: normalizeDateString(pickCol(map, ['prazo limite', 'prazo', 'deadline'])),
        weightPrevKg: wPrev,
        weightCurrKg: wCurr,
        status: normalizeTdpStatus(pickCol(map, ['status', 'situacao'])),
        changesSummary: pickCol(map, ['resumo mudancas', 'alteracoes', 'resumo', 'mudancas']) || 'Importado via planilha/documento.',
        postedInSystem: parseBooleanFlag(pickCol(map, ['postado', 'e click', 'eclick', 'sistema'])),
        scopeAdditional: parseBooleanFlag(pickCol(map, ['adicional escopo', 'escopo adicional', 'adicional'])),
      });
    }
  }

  return {
    detectedKind: detected,
    warnings,
    catalogItems,
    bomItems,
    findings,
    tdpRows,
  };
}

/**
 * Extrai blocos estruturados de texto puro (ex.: saída do mammoth para arquivos Word .docx).
 * Aceita seções nomeadas (ex.: "CATÁLOGO NM", "MATERIAIS / BOM", "TQ / RNC", "TDP")
 * contendo linhas separadas por ";", "|" ou tabulação.
 */
export function extractStructuredFromText(rawText: string): {
  sheets: ParsedImportSheetSummary[];
  warnings: string[];
  catalogItems: MaterialCatalogItem[];
  bomItems: ImportedBomDraft[];
  findings: ImportedFindingDraft[];
  tdpRows: ImportedTdpDraft[];
} {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim());
  const sections: Array<{ name: string; rows: string[][] }> = [];
  let currentName = 'Documento Word';
  let currentRows: string[][] = [];

  const flush = () => {
    if (currentRows.length >= 2) {
      sections.push({ name: currentName, rows: currentRows });
    }
    currentRows = [];
  };

  for (const line of lines) {
    if (!line) {
      flush();
      continue;
    }

    const isDelimited = line.includes(';') || line.includes('|') || line.includes('\t');
    if (isDelimited) {
      const sep = line.includes('|') ? '|' : line.includes(';') ? ';' : '\t';
      const cells = line.split(sep).map((c) => c.trim()).filter((_, idx, arr) => {
        // Ignora bordas vazias de tabelas markdown "| a | b |"
        if (sep === '|' && (idx === 0 || idx === arr.length - 1) && arr[idx] === '') return false;
        return true;
      });
      // Ignora linha separadora markdown |---|---|
      if (cells.length >= 2 && !cells.every((c) => /^[-:]+$/.test(c))) {
        currentRows.push(cells);
      }
    } else if (line.length <= 80) {
      flush();
      currentName = line.replace(/^[#[\]\s]+|[\]\s]+$/g, '');
    }
  }
  flush();

  const sheets: ParsedImportSheetSummary[] = [];
  const warnings: string[] = [];
  const catalogItems: MaterialCatalogItem[] = [];
  const bomItems: ImportedBomDraft[] = [];
  const findings: ImportedFindingDraft[] = [];
  const tdpRows: ImportedTdpDraft[] = [];

  for (const section of sections) {
    const res = classifyTableRows(section.rows, section.name);
    sheets.push({
      name: section.name,
      rowCount: Math.max(0, section.rows.length - 1),
      detectedKind: res.detectedKind,
    });
    warnings.push(...res.warnings);
    catalogItems.push(...res.catalogItems);
    bomItems.push(...res.bomItems);
    findings.push(...res.findings);
    tdpRows.push(...res.tdpRows);
  }

  if (catalogItems.length === 0 && bomItems.length === 0 && findings.length === 0 && tdpRows.length === 0) {
    warnings.push(
      'O documento Word foi lido como texto livre sem tabelas delimitadas. Clique em "Classificar com IA" para extrair e classificar automaticamente Catálogo NM, BOM, TQ/RNC e TDP.'
    );
  }

  return { sheets, warnings, catalogItems, bomItems, findings, tdpRows };
}

export function applyImportToState(
  cases: AuditCase[],
  catalog: MaterialCatalogItem[],
  payload: ImportApplyPayload
): { nextCases: AuditCase[]; nextCatalog: MaterialCatalogItem[]; stats: ImportApplyStats } {
  const stats: ImportApplyStats = {
    catalogAdded: 0,
    catalogUpdated: 0,
    bomAdded: 0,
    bomUpdated: 0,
    findingsAdded: 0,
    findingsUpdated: 0,
    tdpAdded: 0,
    tdpUpdated: 0,
    totalAffected: 0,
  };

  // 1. Catálogo NM
  const nextCatalog = [...catalog];
  for (const incoming of payload.catalogItems) {
    const nmNorm = incoming.nmCode.trim().toUpperCase();
    if (!nmNorm) continue;
    const existingIdx = nextCatalog.findIndex((m) => m.nmCode.trim().toUpperCase() === nmNorm);
    if (existingIdx >= 0) {
      if (payload.importMode === 'merge') {
        nextCatalog[existingIdx] = { ...nextCatalog[existingIdx], ...incoming, nmCode: nmNorm };
        stats.catalogUpdated += 1;
      }
    } else {
      nextCatalog.push({ ...incoming, nmCode: nmNorm });
      stats.catalogAdded += 1;
    }
  }

  // Helper para localizar projeto destino (por P.O. se existir ou targetCaseId)
  const nextCases = cases.map((c) => ({
    ...c,
    bomItems: [...c.bomItems],
    findings: [...c.findings],
    tdpRows: [...c.tdpRows],
  }));

  const findTargetCaseIdx = (poCode?: string): number => {
    if (poCode) {
      const normalized = poCode.trim().toUpperCase();
      const byPo = nextCases.findIndex((c) => c.poCode.trim().toUpperCase() === normalized);
      if (byPo >= 0) return byPo;
    }
    const byId = nextCases.findIndex((c) => c.id === payload.targetCaseId);
    return byId >= 0 ? byId : 0;
  };

  // 2. Materiais / BOM
  if (nextCases.length > 0) {
    payload.bomItems.forEach((incoming, idx) => {
      const cIdx = findTargetCaseIdx(incoming.poCode);
      const targetCase = nextCases[cIdx];
      const existingIdx = targetCase.bomItems.findIndex(
        (b) =>
          b.nmCode.trim().toUpperCase() === incoming.nmCode.trim().toUpperCase() &&
          b.pn.trim().toUpperCase() === incoming.pn.trim().toUpperCase() &&
          b.position.trim() === incoming.position.trim()
      );
      if (existingIdx >= 0) {
        if (payload.importMode === 'merge') {
          targetCase.bomItems[existingIdx] = {
            ...targetCase.bomItems[existingIdx],
            ...incoming,
            poCode: targetCase.poCode,
            projectId: targetCase.id,
          };
          stats.bomUpdated += 1;
        }
      } else {
        targetCase.bomItems.push({
          ...incoming,
          id: `bom-imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          projectId: targetCase.id,
          poCode: targetCase.poCode,
        });
        stats.bomAdded += 1;
      }
    });

    // 3. TQ / RNC / Adicionais
    payload.findings.forEach((incoming, idx) => {
      const cIdx = findTargetCaseIdx(incoming.poCode);
      const targetCase = nextCases[cIdx];
      const existingIdx = targetCase.findings.findIndex(
        (f) => f.recordCode.trim().toUpperCase() === incoming.recordCode.trim().toUpperCase()
      );
      if (existingIdx >= 0) {
        if (payload.importMode === 'merge') {
          targetCase.findings[existingIdx] = {
            ...targetCase.findings[existingIdx],
            ...incoming,
          };
          stats.findingsUpdated += 1;
        }
      } else {
        targetCase.findings.push({
          ...incoming,
          id: `find-imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          resolved: false,
        });
        stats.findingsAdded += 1;
      }
    });

    // 4. TDP
    payload.tdpRows.forEach((incoming, idx) => {
      const cIdx = findTargetCaseIdx(incoming.poCode);
      const targetCase = nextCases[cIdx];
      const existingIdx = targetCase.tdpRows.findIndex(
        (r) => r.pn.trim().toUpperCase() === incoming.pn.trim().toUpperCase()
      );
      if (existingIdx >= 0) {
        if (payload.importMode === 'merge') {
          targetCase.tdpRows[existingIdx] = {
            ...targetCase.tdpRows[existingIdx],
            ...incoming,
          };
          stats.tdpUpdated += 1;
        }
      } else {
        targetCase.tdpRows.push({
          ...incoming,
          id: `tdp-imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        });
        stats.tdpAdded += 1;
      }
    });
  }

  stats.totalAffected =
    stats.catalogAdded +
    stats.catalogUpdated +
    stats.bomAdded +
    stats.bomUpdated +
    stats.findingsAdded +
    stats.findingsUpdated +
    stats.tdpAdded +
    stats.tdpUpdated;

  return { nextCases, nextCatalog, stats };
}

export function countTotalParsedItems(parsed: ParsedImportPayload): number {
  return (
    parsed.catalogItems.length +
    parsed.bomItems.length +
    parsed.findings.length +
    parsed.tdpRows.length
  );
}

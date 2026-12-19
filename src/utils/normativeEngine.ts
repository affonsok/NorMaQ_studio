import type {
  ComplianceStatus,
  DiffSegment,
  ObligationLevel,
  PrecedenceRule,
  QualityIssue,
  StandardClause,
} from '../types/platform';

const MANDATORY_RE = /\b(deve|devem|dever[aá]|dever[aã]o|obrigatoriamente|shall|must|required|exigid[oa]|mandat[oó]ri[oa])\b/i;
const RECOMMENDATION_RE = /\b(recomenda-se|recomendad[oa]|preferencialmente|should|recommended|sugere-se|idealmente)\b/i;

const VAGUE_TERMS = [
  'adequado',
  'adequada',
  'adequados',
  'adequadas',
  'suficiente',
  'suficientes',
  'quando aplicável',
  'quando aplicavel',
  'razoável',
  'razoavel',
  'etc.',
  'etc',
  'conforme necessário',
  'conforme necessario',
  'se possível',
  'se possivel',
  'apropriado',
  'apropriada',
  'satisfatório',
  'satisfatorio',
  'em tempo hábil',
  'em tempo habil',
  'de boa qualidade',
  'tão rápido quanto possível',
  'como de costume',
  'boas práticas',
  'boas praticas',
  'possivelmente',
  'aproximadamente',
  'eventualmente',
  'provavelmente',
  'preferencialmente',
];

const CITATION_PATTERNS = [
  /\bANP[- ]?SGIP[- ]?\d{4}(?:[- ]?REV\.?\s*\d+)?/gi,
  /\bN[- ]\d{4}(?:\s*Rev\.?\s*[A-Z0-9]+)?/gi,
  /\bIOGP[- ]?JIP33[- ]?S[- ]?\d{3}/gi,
  /\bJIP33[- ]?S[- ]?\d{3}/gi,
  /\bAPI\s*(?:Spec|RP|Std)?\s*(?:6A|17D|5CT|16C|14A|6D|5L|1104)(?:[- ]?\d+ED)?/gi,
  /\bISO\s*(?:10423|13628(?:-\d+)?|15156(?:-\d+)?|9001|14001|21457)/gi,
  /\bNACE\s*MR0175/gi,
  /\bASME\s*(?:VIII|B31\.3|B31\.8|BPVC|IX)/gi,
  /\bIEC\s*(?:61508|61511|60079)/gi,
  /\bDNV[- ]?(?:OS|RP|ST)[- ]?[A-Z0-9]+/gi,
];

const UNIT_GROUPS: Array<{ family: string; imperial: RegExp; metric: RegExp }> = [
  {
    family: 'pressão',
    imperial: /\b\d+(?:[.,]\d+)?\s*(?:psi|ksi|psig|psia)\b/gi,
    metric: /\b\d+(?:[.,]\d+)?\s*(?:bar|mpa|kpa)\b/gi,
  },
  {
    family: 'comprimento',
    imperial: /\b\d+(?:[.,]\d+)?\s*(?:in|pol|polegadas?|ft)\b/gi,
    metric: /\b\d+(?:[.,]\d+)?\s*(?:mm|cm)\b/gi,
  },
  {
    family: 'temperatura',
    imperial: /-?\d+(?:[.,]\d+)?\s*°?\s*f\b/gi,
    metric: /-?\d+(?:[.,]\d+)?\s*°\s*c\b/gi,
  },
];

const STOP_WORDS = new Set([
  'para', 'como', 'mais', 'menos', 'com', 'sem', 'por', 'que', 'dos', 'das', 'uma', 'uns', 'umas',
  'este', 'esta', 'isso', 'esse', 'essa', 'ser', 'sao', 'foi', 'nos', 'nas', 'pelos', 'pelas',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'will', 'must', 'shall',
  'deve', 'devem', 'todo', 'toda', 'todos', 'todas', 'sobre', 'entre', 'apos', 'antes', 'onde',
]);

export function classifyObligation(text: string): ObligationLevel {
  if (MANDATORY_RE.test(text)) return 'mandatoria';
  if (RECOMMENDATION_RE.test(text)) return 'recomendacao';
  return 'informativa';
}

export function normalizeNormCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/\s+REV\.?\s*[A-Z0-9]+$/i, '')
    .replace(/\bJIP33-S-616\b/, 'IOGP-JIP33-S-616')
    .replace(/\bAPI\s+6A\b/, 'API-6A-21ED')
    .replace(/\bAPI\s+17D\b/, 'API-17D')
    .replace(/\bAPI\s+5CT\b/, 'API-5CT')
    .replace(/\bISO\s+10423\b/, 'ISO-10423')
    .replace(/\bISO\s+15156\b/, 'NACE-MR0175')
    .replace(/\bNACE\s+MR0175\b/, 'NACE-MR0175')
    .replace(/\bANP\s+SGIP\s+2016\b/, 'ANP-SGIP-2016')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim();
}

export function extractCitedCodes(text: string): string[] {
  const found = new Set<string>();
  for (const rx of CITATION_PATTERNS) {
    rx.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      found.add(m[0].replace(/\s+/g, ' ').trim());
    }
  }
  return Array.from(found);
}

export function extractUnitsFound(text: string): string[] {
  const units = new Set<string>();
  const rx = /\b-?\d+(?:[.,]\d+)?\s*(?:psi|ksi|bar|mpa|kpa|mm|cm|in|pol|°\s*c|°\s*f|hrc|hb|kn|kg|m³|l\/min)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    units.add(m[0].replace(/\s+/g, ' ').trim());
  }
  return Array.from(units);
}

export function tokenizeForSearch(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\-./]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

export interface ClauseDraft {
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

export function segmentTextIntoClauses(rawText: string, docCode: string): ClauseDraft[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized
    .split(/\n{2,}|(?=\n(?:\d+(?:\.\d+){0,3}\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ]))/)
    .map((b) => b.trim())
    .filter((b) => b.length >= 12);

  let currentSection = 'Seção Geral';
  let currentPage = 1;
  const clauses: ClauseDraft[] = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const pageMarker = block.match(/\[\s*(?:p[áa]g\.?|page)\s*(\d+)\s*\]/i);
    if (pageMarker) {
      currentPage = Math.max(1, Number(pageMarker[1]) || currentPage);
    }

    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const firstLine = lines[0] || block;
    const headingMatch = firstLine.match(/^(\d+(?:\.\d+){0,3})[\s.\-–]+([^\n]{3,120})$/);
    if (firstLine.startsWith('#')) {
      currentSection = firstLine.replace(/^#+\s*/, '').trim();
      if (lines.length === 1) continue;
    }

    const clauseNumber = headingMatch ? headingMatch[1] : `${clauses.length + 1}.0`;
    const title = headingMatch
      ? headingMatch[2].slice(0, 90)
      : firstLine.replace(/^#+\s*/, '').slice(0, 75);
    const bodyText = lines
      .join(' ')
      .replace(/\[\s*(?:p[áa]g\.?|page)\s*\d+\s*\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (bodyText.length < 10) continue;

    if (lines.length === 1 && bodyText.length < 80 && !MANDATORY_RE.test(bodyText) && !bodyText.endsWith('.')) {
      currentSection = bodyText;
      continue;
    }

    const anchorId = `${docCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-c-${clauseNumber.replace(/\./g, '-')}-${i + 1}`;
    const units = extractUnitsFound(bodyText);

    clauses.push({
      section: currentSection,
      clauseNumber,
      title,
      text: bodyText,
      page: currentPage > 1 ? currentPage : Math.max(1, Math.floor(clauses.length / 6) + 1),
      anchorId,
      obligation: classifyObligation(bodyText),
      citedCodes: extractCitedCodes(bodyText),
      unitsFound: units,
      numericSpecs: bodyText.match(/\b\d+(?:[.,]\d+)?\s*(?:psi|bar|mpa|hrc|mm|in|°c|°f|%)/gi) || [],
    });
  }

  return clauses;
}

/**
 * Busca híbrida BM25 + TF-IDF Cosseno sobre cláusulas indexadas (100% local e determinística).
 */
export function rankClausesHybrid(
  query: string,
  clauses: StandardClause[],
  topK = 12
): Array<{ clause: StandardClause; score: number }> {
  const qTokens = tokenizeForSearch(query);
  if (qTokens.length === 0 || clauses.length === 0) return [];

  const normQuery = query.toLowerCase().trim();
  const docsTokens = clauses.map((c) =>
    tokenizeForSearch(`${c.docCode} ${c.clauseNumber} ${c.title} ${c.text} ${c.citedCodes.join(' ')}`)
  );
  const avgLen =
    docsTokens.reduce((sum, toks) => sum + toks.length, 0) / Math.max(1, docsTokens.length);

  const df = new Map<string, number>();
  for (const toks of docsTokens) {
    for (const unique of new Set(toks)) {
      df.set(unique, (df.get(unique) || 0) + 1);
    }
  }

  const N = clauses.length;
  const k1 = 1.4;
  const b = 0.72;

  const qFreq = new Map<string, number>();
  for (const t of qTokens) qFreq.set(t, (qFreq.get(t) || 0) + 1);

  const results: Array<{ clause: StandardClause; score: number }> = [];

  for (let i = 0; i < N; i += 1) {
    const toks = docsTokens[i];
    const clause = clauses[i];
    const freq = new Map<string, number>();
    for (const t of toks) freq.set(t, (freq.get(t) || 0) + 1);

    let bm25 = 0;
    let dot = 0;
    let normDoc = 0;
    let normQ = 0;

    for (const [term, qf] of qFreq.entries()) {
      const termDf = df.get(term) || 0;
      const idf = Math.log(1 + (N - termDf + 0.5) / (termDf + 0.5));
      const tf = freq.get(term) || 0;
      if (tf > 0) {
        bm25 += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (toks.length / Math.max(1, avgLen)))));
        dot += (1 + Math.log(tf)) * idf * ((1 + Math.log(qf)) * idf);
      }
      const qWeight = (1 + Math.log(qf)) * idf;
      normQ += qWeight * qWeight;
    }

    for (const [term, tf] of freq.entries()) {
      const termDf = df.get(term) || 0;
      const idf = Math.log(1 + (N - termDf + 0.5) / (termDf + 0.5));
      const w = (1 + Math.log(tf)) * idf;
      normDoc += w * w;
    }

    const cosine = normDoc > 0 && normQ > 0 ? dot / (Math.sqrt(normDoc) * Math.sqrt(normQ)) : 0;

    // Boost exato para códigos de norma (ex.: "API 6A", "N-2752", "NACE MR0175")
    let exactBoost = 0;
    const codeHay = `${clause.docCode} ${clause.clauseNumber}`.toLowerCase();
    if (codeHay.includes(normQuery)) exactBoost += 4.5;
    else if (clause.text.toLowerCase().includes(normQuery)) exactBoost += 1.6;
    else if (clause.citedCodes.some((cc) => cc.toLowerCase().includes(normQuery))) exactBoost += 2.2;

    const combined = bm25 * 0.55 + cosine * 3.8 + exactBoost;
    if (combined > 0.08) {
      results.push({ clause, score: Number(combined.toFixed(4)) });
    }
  }

  return results.sort((a, bItem) => bItem.score - a.score).slice(0, topK);
}

/**
 * Redline Diff entre duas listas de cláusulas (alinhado por número de cláusula e texto).
 */
export function computeClauseDiff(
  leftClauses: Array<{ clauseNumber: string; text: string; page?: number; section?: string }>,
  rightClauses: Array<{ clauseNumber: string; text: string; page?: number; section?: string }>
): DiffSegment[] {
  const rightMap = new Map<string, (typeof rightClauses)[number]>();
  for (const rc of rightClauses) {
    rightMap.set(rc.clauseNumber.trim(), rc);
  }

  const consumed = new Set<string>();
  const segments: DiffSegment[] = [];

  for (const lc of leftClauses) {
    const key = lc.clauseNumber.trim();
    const match = rightMap.get(key);
    if (!match) {
      segments.push({
        type: 'delete',
        clauseNumber: key,
        leftText: lc.text,
        rightText: '',
        leftPage: lc.page,
        section: lc.section,
      });
      continue;
    }
    consumed.add(key);
    const normL = lc.text.replace(/\s+/g, ' ').trim();
    const normR = match.text.replace(/\s+/g, ' ').trim();
    segments.push({
      type: normL === normR ? 'equal' : 'modify',
      clauseNumber: key,
      leftText: lc.text,
      rightText: match.text,
      leftPage: lc.page,
      rightPage: match.page,
      section: match.section || lc.section,
    });
  }

  for (const rc of rightClauses) {
    const key = rc.clauseNumber.trim();
    if (!consumed.has(key)) {
      segments.push({
        type: 'insert',
        clauseNumber: key,
        leftText: '',
        rightText: rc.text,
        rightPage: rc.page,
        section: rc.section,
      });
    }
  }

  return segments.sort((a, b) => a.clauseNumber.localeCompare(b.clauseNumber, 'pt-BR', { numeric: true }));
}

export interface WordDiffToken {
  text: string;
  kind: 'same' | 'add' | 'del';
}

export function computeWordDiff(before: string, after: string): WordDiffToken[] {
  const a = before.split(/\s+/).filter(Boolean);
  const b = after.split(/\s+/).filter(Boolean);
  const m = a.length;
  const n = b.length;

  // LCS matrix for crisp word-level redline diff
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) dp[i][j] = 1 + dp[i + 1][j + 1];
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: WordDiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ text: a[i], kind: 'same' });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ text: a[i], kind: 'del' });
      i += 1;
    } else {
      out.push({ text: b[j], kind: 'add' });
      j += 1;
    }
  }
  while (i < m) {
    out.push({ text: a[i], kind: 'del' });
    i += 1;
  }
  while (j < n) {
    out.push({ text: b[j], kind: 'add' });
    j += 1;
  }
  return out;
}

/**
 * Motor QVscribe Determinístico (Score 1–5 + lista detalhada de defeitos redacionais/técnicos).
 */
export function evaluateRequirementQuality(text: string): {
  score: number;
  issues: QualityIssue[];
} {
  const issues: QualityIssue[] = [];
  const lower = text.toLowerCase();

  // 1. Termos vagos/ambíguos
  const matchedVague = VAGUE_TERMS.filter((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(?:^|[\\s,.;:(])${escaped}(?:$|[\\s,.;:)])`, 'i');
    return rx.test(lower);
  });
  for (const term of matchedVague) {
    issues.push({
      kind: 'termo_vago',
      severity: 'media',
      token: term,
      message: `Termo vago ou subjetivo detectado: "${term}".`,
      suggestion: `Substitua "${term}" por critério mensurável com norma, tolerância ou limite numérico verificável.`,
    });
  }

  // 2. Verbo imperativo claro ausente
  if (text.length > 25 && !MANDATORY_RE.test(text) && !RECOMMENDATION_RE.test(text)) {
    issues.push({
      kind: 'sem_verbo',
      severity: 'media',
      token: 'verbo de obrigação',
      message: 'Ausência de verbo normativo claro ("deve", "shall", "recomenda-se").',
      suggestion: 'Reescreva utilizando verbo imperativo inequívoco (ex.: "O equipamento deve suportar...").',
    });
  }

  // 3. Falta de critério mensurável/testável
  const hasNumberOrStandard = /\d/.test(text) || extractCitedCodes(text).length > 0;
  if (text.length > 30 && !hasNumberOrStandard) {
    issues.push({
      kind: 'nao_mensuravel',
      severity: 'alta',
      token: 'sem métrica/norma',
      message: 'Cláusula sem parâmetro numérico, tolerância ou referência normativa testável.',
      suggestion: 'Inclua valor limite, método de ensaio (FAT/SIT/PMI/Charpy) ou código de norma aplicável.',
    });
  }

  // 4. Múltiplos requisitos na mesma frase (cláusula composta)
  const mandatoryHits = text.match(/\b(deve|devem|dever[aá]|shall|must)\b/gi) || [];
  if (mandatoryHits.length >= 2) {
    issues.push({
      kind: 'composto',
      severity: 'media',
      token: `${mandatoryHits.length} verbos "deve"`,
      message: `Cláusula composta com ${mandatoryHits.length} requisitos obrigatórios misturados.`,
      suggestion: 'Desmembre em requisitos atômicos independentes para permitir rastreabilidade individual (FAT/SIT).',
    });
  }

  // 5. Mistura de unidades (ex.: psi + bar/MPa, in + mm, °F + °C)
  for (const grp of UNIT_GROUPS) {
    const hasImp = grp.imperial.test(text);
    grp.imperial.lastIndex = 0;
    const hasMet = grp.metric.test(text);
    grp.metric.lastIndex = 0;
    if (hasImp && hasMet) {
      issues.push({
        kind: 'mistura_unidades',
        severity: 'alta',
        token: grp.family,
        message: `Mistura de sistemas de unidades (${grp.family}: imperial e métrico) na mesma cláusula.`,
        suggestion: `Padronize a unidade de ${grp.family} em um único sistema (ex.: somente psi ou MPa) conforme o projeto.`,
      });
    }
  }

  // 6. Contradições numéricas internas simples (ex.: "15.000 psi" e "10.000 psi" na mesma cláusula sem "mínimo/faixa")
  const psiValues = Array.from(text.matchAll(/(\d{1,2}[.,]?\d{3})\s*psi/gi)).map((m) =>
    Number(m[1].replace(/[.,]/g, ''))
  );
  const uniquePsi = Array.from(new Set(psiValues));
  if (uniquePsi.length >= 2 && !/\b(de|entre|faixa|at[ée]|a)\b/i.test(text)) {
    issues.push({
      kind: 'contradicao_numerica',
      severity: 'alta',
      token: `${uniquePsi.join(' vs ')} psi`,
      message: `Valores distintos de pressão (${uniquePsi.join(' vs ')} psi) citados na mesma cláusula.`,
      suggestion: 'Elimine a ambiguidade confirmando qual classe de pressão é mandatória (15.000 psi ou 10.000 psi).',
    });
  }

  // Cálculo do Score 1–5
  let penalty = 0;
  for (const issue of issues) {
    if (issue.severity === 'alta') penalty += 1.2;
    else if (issue.severity === 'media') penalty += 0.65;
    else penalty += 0.3;
  }
  const score = Math.max(1, Math.min(5, Math.round((5 - penalty) * 10) / 10));
  return { score, issues };
}

function parsePsi(text: string): number | null {
  const psiMatch = text.match(/(\d{1,3}(?:[.,]\d{3})+|\d{4,5})\s*psi/i);
  if (psiMatch) {
    const num = Number(psiMatch[1].replace(/[.,]/g, ''));
    if (Number.isFinite(num) && num >= 500) return num;
  }
  const barMatch = text.match(/(\d{3,4})\s*bar/i);
  if (barMatch) {
    const bar = Number(barMatch[1]);
    if (Number.isFinite(bar)) return Math.round(bar * 14.5038);
  }
  return null;
}

export interface ComplianceEvaluationInput {
  clauseText: string;
  page: number;
  anchorId: string;
  corpusClauses: StandardClause[];
  docSourceGroupByDocId: Map<string, string>;
  docValidityByDocId: Map<string, string>;
  precedenceRules: PrecedenceRule[];
}

export interface ComplianceEvaluationResult {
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
}

export function evaluateClauseCompliance(
  input: ComplianceEvaluationInput
): ComplianceEvaluationResult {
  const quality = evaluateRequirementQuality(input.clauseText);
  const rankMap = new Map<string, PrecedenceRule>();
  for (const r of input.precedenceRules) rankMap.set(r.sourceGroup, r);

  // Encontra as cláusulas mais relevantes usando busca híbrida, priorizando precedência normativa
  const hits = rankClausesHybrid(input.clauseText, input.corpusClauses, 8);
  const rankedWithPrecedence = hits
    .map((h) => {
      const grp = input.docSourceGroupByDocId.get(h.clause.documentId) || 'API_ISO';
      const rule = rankMap.get(grp);
      const validity = input.docValidityByDocId.get(h.clause.documentId) || 'Vigente';
      return { ...h, grp, rank: rule?.rank ?? 99, validity };
    })
    .sort((a, b) => {
      // Se relevância similar (<0.8 de diferença), vence maior precedência normativa
      if (a.validity === 'Vigente' && b.validity !== 'Vigente') return -1;
      if (b.validity === 'Vigente' && a.validity !== 'Vigente') return 1;
      if (Math.abs(a.score - b.score) < 0.8) return a.rank - b.rank;
      return b.score - a.score;
    });

  const best = rankedWithPrecedence[0];
  const lower = input.clauseText.toLowerCase();

  let status: ComplianceStatus = 'CONFORME';
  let justificativa = '';
  let sugestao = '';
  let confidence = best ? Math.min(0.97, Math.max(0.45, best.score / 5.5)) : 0.42;

  // Regra 1: Referência a norma obsoleta
  const mentionsObsolete =
    /rev\.?\s*1\b/i.test(lower) && /anp[- ]?sgip/i.test(lower) ||
    /n[- ]2752\s*rev\.?\s*b\b/i.test(lower) ||
    /api\s*6a\s*20/i.test(lower) ||
    /obsolet/i.test(lower);

  if (mentionsObsolete) {
    status = 'CONFLITO_NORMATIVO';
    justificativa =
      'O documento referencia revisão normativa superada/obsoleta. Conforme a hierarquia de precedência ativa, deve-se adotar a revisão vigente (ANP-SGIP-2016 Rev. 2 / N-2752 Rev. C / API-6A-21ED).';
    sugestao =
      'Atualize a referência para a revisão vigente e solicite revalidação técnica antes do fechamento do Gate.';
    confidence = 0.94;
  } else if (
    // Regra 2: Conflito de pressão (10.000 psi / 690 bar vs 15.000 psi exigido)
    parsePsi(input.clauseText) !== null &&
    parsePsi(input.clauseText)! < 14000 &&
    best &&
    parsePsi(best.clause.text) !== null &&
    parsePsi(best.clause.text)! >= 14500
  ) {
    const foundPsi = parsePsi(input.clauseText)!;
    const reqPsi = parsePsi(best.clause.text)!;
    status = 'NAO_CONFORME';
    justificativa = `Divergência crítica de classe de pressão: o documento informa ${foundPsi.toLocaleString('pt-BR')} psi, enquanto a norma de maior precedência (${best.clause.docCode} §${best.clause.clauseNumber}) exige ${reqPsi.toLocaleString('pt-BR')} psi.`;
    sugestao = `Adequie a especificação para ${reqPsi.toLocaleString('pt-BR')} psi (API 6A 21ª Ed. / N-2752 Rev. C) ou abra imediatamente um Desvio Técnico (MOC) com análise de risco de blowout.`;
    confidence = 0.96;
  } else if (
    // Regra 3: Incompatibilidade NACE MR0175 / serviço ácido H2S
    (/aço carbono comum|a36|astm a36|sem controle de dureza|dureza\s*>\s*22|28\s*hrc|26\s*hrc|não atend.*nace|nao atend.*nace/i.test(lower)) &&
    (/h2s|ácid|acid|nace|sour|poço|anm|válvula/i.test(lower) || (best && /nace|mr0175|h2s|22 hrc/i.test(best.clause.text)))
  ) {
    status = 'NAO_CONFORME';
    justificativa =
      'Material ou limite de dureza incompatível com serviço ácido (sour service / H2S). NACE MR0175 / ISO 15156 exige resistência a SSC/SICC e dureza controlada (≤ 22 HRC para aços baixa liga).';
    sugestao =
      'Especifique liga qualificada conforme NACE MR0175 (ex.: AISI 4130 modificado ≤ 22 HRC, Inconel 625 clad ou Duplex UNS S31803) e inclua certificado de dureza e laudo HIC/SSC.';
    confidence = 0.95;
  } else if (
    // Regra 4: Requisito ausente / não atendido explicitamente
    /\b(não inclui|nao inclui|exclu[íi]d[oa]|não prev[êe]|nao prev[êe]|não fornecido|pendente de definição|a definir pelo fornecedor|tbd)\b/i.test(lower)
  ) {
    status = 'AUSENTE';
    justificativa =
      'Escopo ou evidência obrigatória está ausente, excluída ou marcada como "a definir/TBD" no documento analisado.';
    sugestao =
      'Incorpore explicitamente o requisito, critérios de aceitação FAT/SIT e responsável pelo fornecimento antes de aprovar a proposta.';
    confidence = 0.89;
  } else if (quality.issues.some((i) => i.kind === 'mistura_unidades')) {
    status = 'PARCIALMENTE_CONFORME';
    justificativa =
      'Requisito parcialmente aderente, mas apresenta mistura de unidades de medida (imperial e métrica), elevando risco de erro de fabricação/teste.';
    sugestao = quality.issues.find((i) => i.kind === 'mistura_unidades')?.suggestion || 'Padronize as unidades.';
    confidence = 0.88;
  } else if (quality.issues.some((i) => i.kind === 'termo_vago' || i.kind === 'nao_mensuravel')) {
    status = 'PARCIALMENTE_CONFORME';
    const first = quality.issues.find((i) => i.kind === 'termo_vago' || i.kind === 'nao_mensuravel')!;
    justificativa = `Score QVscribe reduzido (${quality.score.toFixed(1)}/5): ${first.message}`;
    sugestao = first.suggestion;
    confidence = 0.85;
  } else if (!best || best.score < 0.7) {
    status = 'AUSENTE';
    justificativa =
      'Não foi encontrada cláusula normativa diretamente correspondente na Baseline vinculada para comprovar aderência.';
    sugestao =
      'Vincule manualmente a norma aplicável ou adicione a referência técnica ao repositório (Pasta / Site / API).';
    confidence = 0.52;
  } else {
    status = 'CONFORME';
    justificativa = `Requisito claro e aderente à referência ${best.clause.docCode} (${best.clause.docVersion}) §${best.clause.clauseNumber} — qualidade redacional ${quality.score.toFixed(1)}/5.`;
    sugestao = 'Nenhuma ação corretiva obrigatória. Manter rastreabilidade até a verificação em FAT/SIT.';
  }

  return {
    status,
    scoreQualidade: quality.score,
    nivelConfianca: Number(confidence.toFixed(2)),
    trechoDocumentoUsuario: input.clauseText,
    pagina: input.page,
    ancoraId: input.anchorId,
    normaReferenciaCodigo: best?.clause.docCode || null,
    normaReferenciaVersao: best?.clause.docVersion || null,
    normaReferenciaClausula: best?.clause.clauseNumber || null,
    normaReferenciaTexto: best?.clause.text || null,
    normaReferenciaOrigem: best ? `Pasta · ${best.grp}` : null,
    normaPrecedenciaRank: best?.rank ?? null,
    justificativaTecnica: justificativa,
    sugestaoCorrecao: sugestao,
    issues: quality.issues,
  };
}

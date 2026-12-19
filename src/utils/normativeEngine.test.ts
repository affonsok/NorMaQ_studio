import assert from 'node:assert/strict';
import test from 'node:test';
import type { PrecedenceRule, StandardClause } from '../types/platform';
import {
  classifyObligation,
  computeClauseDiff,
  computeWordDiff,
  evaluateClauseCompliance,
  evaluateRequirementQuality,
  extractCitedCodes,
  rankClausesHybrid,
  segmentTextIntoClauses,
} from './normativeEngine';

const SAMPLE_CLAUSES: StandardClause[] = [
  {
    id: 'c1',
    documentId: 'd-anp',
    docCode: 'ANP-SGIP-2016',
    docVersion: 'Rev. 2',
    section: 'Integridade',
    clauseNumber: '4.2',
    title: 'Barreiras de Poço',
    text: 'O sistema de Árvore de Natal Molhada deve suportar pressão de trabalho nominal de 15.000 psi e manter duas barreiras independentes.',
    page: 3,
    anchorId: 'anp-4-2',
    obligation: 'mandatoria',
    citedCodes: ['API 6A', 'ISO 10423'],
    unitsFound: ['15.000 psi'],
    numericSpecs: ['15.000 psi'],
  },
  {
    id: 'c2',
    documentId: 'd-nace',
    docCode: 'NACE-MR0175',
    docVersion: '2021',
    section: 'Serviço Ácido',
    clauseNumber: '7.1',
    title: 'Limite de Dureza',
    text: 'Materiais metálicos expostos a H2S devem atender dureza máxima de 22 HRC conforme ISO 15156.',
    page: 5,
    anchorId: 'nace-7-1',
    obligation: 'mandatoria',
    citedCodes: ['ISO 15156'],
    unitsFound: ['22 HRC'],
    numericSpecs: ['22 HRC'],
  },
];

const PRECEDENCE: PrecedenceRule[] = [
  { rank: 1, sourceGroup: 'ANP', label: 'ANP', description: 'Regulatório' },
  { rank: 2, sourceGroup: 'N_INTERNA', label: 'N-Interna', description: 'Interna' },
  { rank: 4, sourceGroup: 'API_ISO', label: 'API/ISO/NACE', description: 'Internacional' },
];

test('classifyObligation differentiates mandatory, recommendation, and informative', () => {
  assert.equal(classifyObligation('A válvula deve suportar 15.000 psi.'), 'mandatoria');
  assert.equal(classifyObligation('Recomenda-se pintura epóxi offshore.'), 'recomendacao');
  assert.equal(classifyObligation('Este anexo descreve o contexto do campo.'), 'informativa');
});

test('extractCitedCodes extracts API, ISO, NACE, ANP, and N- codes', () => {
  const codes = extractCitedCodes('Conforme API 6A, N-2752 Rev. C, NACE MR0175 e ISO 10423.');
  assert.ok(codes.some((c) => c.includes('API 6A')));
  assert.ok(codes.some((c) => c.includes('N-2752')));
  assert.ok(codes.some((c) => c.includes('NACE MR0175')));
  assert.ok(codes.some((c) => c.includes('ISO 10423')));
});

test('evaluateRequirementQuality catches vague terms, mixed units, and compound clauses', () => {
  const vague = evaluateRequirementQuality('Aplicar pintura adequada conforme necessário.');
  assert.ok(vague.score < 3.5);
  assert.ok(vague.issues.some((i) => i.kind === 'termo_vago'));

  const mixed = evaluateRequirementQuality('O corpo deve suportar 15.000 psi (1034 bar) em serviço ácido.');
  assert.ok(mixed.issues.some((i) => i.kind === 'mistura_unidades'));

  const compound = evaluateRequirementQuality('O equipamento deve suportar 15.000 psi e deve ser testado em fábrica conforme API 6A.');
  assert.ok(compound.issues.some((i) => i.kind === 'composto'));
});

test('rankClausesHybrid prioritizes exact standard codes and relevant text', () => {
  const hits = rankClausesHybrid('NACE MR0175 dureza H2S 22 HRC', SAMPLE_CLAUSES);
  assert.equal(hits[0]?.clause.docCode, 'NACE-MR0175');
});

test('evaluateClauseCompliance flags pressure conflict and NACE incompatibility', () => {
  const srcMap = new Map([['d-anp', 'ANP'], ['d-nace', 'API_ISO']]);
  const valMap = new Map([['d-anp', 'Vigente'], ['d-nace', 'Vigente']]);

  const pressureRes = evaluateClauseCompliance({
    clauseText: 'A Árvore de Natal Molhada fornecida deve operar com pressão nominal de 10.000 psi.',
    page: 2,
    anchorId: 'p1',
    corpusClauses: SAMPLE_CLAUSES,
    docSourceGroupByDocId: srcMap,
    docValidityByDocId: valMap,
    precedenceRules: PRECEDENCE,
  });
  assert.equal(pressureRes.status, 'NAO_CONFORME');
  assert.equal(pressureRes.normaReferenciaCodigo, 'ANP-SGIP-2016');

  const naceRes = evaluateClauseCompliance({
    clauseText: 'O corpo em contato com H2S será fornecido em aço carbono comum ASTM A36 com dureza 28 HRC.',
    page: 3,
    anchorId: 'p2',
    corpusClauses: SAMPLE_CLAUSES,
    docSourceGroupByDocId: srcMap,
    docValidityByDocId: valMap,
    precedenceRules: PRECEDENCE,
  });
  assert.equal(naceRes.status, 'NAO_CONFORME');
});

test('computeClauseDiff and computeWordDiff identify insert, delete, and modify accurately', () => {
  const diff = computeClauseDiff(
    [
      { clauseNumber: '1.1', text: 'Texto igual.' },
      { clauseNumber: '1.2', text: 'Pressão máxima de 10.000 psi.' },
    ],
    [
      { clauseNumber: '1.1', text: 'Texto igual.' },
      { clauseNumber: '1.2', text: 'Pressão máxima de 15.000 psi.' },
      { clauseNumber: '1.3', text: 'Nova cláusula inserida.' },
    ]
  );
  assert.equal(diff[0].type, 'equal');
  assert.equal(diff[1].type, 'modify');
  assert.equal(diff[2].type, 'insert');

  const tokens = computeWordDiff('pressão de 10.000 psi', 'pressão de 15.000 psi');
  assert.ok(tokens.some((t) => t.kind === 'del' && t.text === '10.000'));
  assert.ok(tokens.some((t) => t.kind === 'add' && t.text === '15.000'));
});

test('segmentTextIntoClauses splits sections and extracts metadata', () => {
  const text = `# 1. Escopo\n\n1.1 Pressão Nominal\nO equipamento deve suportar 15.000 psi conforme API 6A.\n\n1.2 Material\nComponentes em contato com H2S devem atender NACE MR0175.`;
  const clauses = segmentTextIntoClauses(text, 'N-2752');
  assert.equal(clauses.length, 2);
  assert.equal(clauses[0].clauseNumber, '1.1');
  assert.equal(clauses[0].obligation, 'mandatoria');
  assert.ok(clauses[0].citedCodes.some((c) => c.includes('API 6A')));
});

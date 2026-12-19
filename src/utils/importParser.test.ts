import assert from 'node:assert/strict';
import test from 'node:test';
import { MATERIAL_CATALOG, SEED_AUDITS } from '../data/seedAudits';
import {
  applyImportToState,
  classifyTableRows,
  detectEntityKindFromHeaders,
  extractStructuredFromText,
  parseBrazilianNumber,
  parseCsvRows,
} from './importParser';

test('parseBrazilianNumber handles pt-BR decimals, thousands, and currency', () => {
  assert.equal(parseBrazilianNumber('7,85'), 7.85);
  assert.equal(parseBrazilianNumber('1.250,50'), 1250.5);
  assert.equal(parseBrazilianNumber('R$ 8.500,00'), 8500);
  assert.equal(parseBrazilianNumber('9.120 kg'), 9120);
  assert.equal(parseBrazilianNumber(4.2), 4.2);
  assert.equal(parseBrazilianNumber('', 10), 10);
});

test('parseCsvRows supports semicolon delimiter and quoted values', () => {
  const csv = '\uFEFFCódigo NM;Descrição;Densidade\nNM-99001;"Chapa A572; Gr.50";7,85\n';
  const rows = parseCsvRows(csv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1], ['NM-99001', 'Chapa A572; Gr.50', '7,85']);
});

test('detectEntityKindFromHeaders classifies catalog, bom, finding, and tdp accurately', () => {
  assert.equal(
    detectEntityKindFromHeaders(['Código NM', 'Material', 'Densidade', 'Lead time médio'], 'Catalogo_NM'),
    'catalog'
  );
  assert.equal(
    detectEntityKindFromHeaders(['P.O.', 'PN', 'Posição', 'NM', 'Qtd', 'Volume dm³', 'OC'], 'Materiais_BOM'),
    'bom'
  );
  assert.equal(
    detectEntityKindFromHeaders(['Código', 'Tipo', 'Severidade', 'Setor', 'Prazo', 'Impacto custo'], 'TQ_RNC'),
    'finding'
  );
  assert.equal(
    detectEntityKindFromHeaders(['PN', 'Equipamento', 'Rev anterior', 'Rev atual', 'Peso ant', 'Peso atual', 'Postado'], 'Controle_TDP'),
    'tdp'
  );
});

test('classifyTableRows parses NM catalog and BOM rows cleanly', () => {
  const catalogRes = classifyTableRows(
    [
      ['Código NM', 'Descrição', 'Material', 'Classe', 'Norma', 'Densidade', 'Origem', 'Lead time médio', 'Ensaios exigidos'],
      ['NM-88100', 'Flange Duplex', 'A182 F51', 'Inox Duplex', 'API 6A', '7,80', 'Importado', '75', 'Charpy + PMI'],
    ],
    'Catalogo_NM'
  );
  assert.equal(catalogRes.detectedKind, 'catalog');
  assert.equal(catalogRes.catalogItems.length, 1);
  assert.equal(catalogRes.catalogItems[0].densityKgDm3, 7.8);
  assert.equal(catalogRes.catalogItems[0].origin, 'Importado');
  assert.equal(catalogRes.catalogItems[0].avgLeadTimeDays, 75);

  const bomRes = classifyTableRows(
    [
      ['P.O.', 'PN', 'Posição', 'NM', 'Qtd', 'Volume', 'Densidade', 'Origem', 'Lead time', 'OC', 'Status OC'],
      ['PO-4500192840', 'PN-910', '05', 'NM-88100', '4', '12,5', '7,80', 'Importado', '75', 'OC-7712', 'Cotação'],
    ],
    'Materiais_BOM'
  );
  assert.equal(bomRes.detectedKind, 'bom');
  assert.equal(bomRes.bomItems.length, 1);
  assert.equal(bomRes.bomItems[0].quantity, 4);
  assert.equal(bomRes.bomItems[0].unitVolumeDm3, 12.5);
  assert.equal(bomRes.bomItems[0].ocStatus, 'Cotação');
});

test('extractStructuredFromText parses delimited sections from Word text', () => {
  const wordText = [
    'CATÁLOGO NM',
    'Código NM | Material | Densidade | Origem | Lead time médio',
    'NM-77500 | Inconel 625 | 8,44 | Importado | 110',
    '',
    'TQ / RNC / ADICIONAIS',
    'Código | Tipo | Severidade | Setor | Título | Prazo',
    'TQ-901 | TQ | critica | Cliente | Validar dureza NACE | 2026-12-30',
  ].join('\n');

  const extracted = extractStructuredFromText(wordText);
  assert.equal(extracted.catalogItems.length, 1);
  assert.equal(extracted.catalogItems[0].nmCode, 'NM-77500');
  assert.equal(extracted.findings.length, 1);
  assert.equal(extracted.findings[0].recordCode, 'TQ-901');
  assert.equal(extracted.findings[0].severity, 'critica');
});

test('applyImportToState supports merge and append cleanly without mutating originals', () => {
  const firstCase = SEED_AUDITS[0];
  const existingNm = MATERIAL_CATALOG[0].nmCode;
  const origCatalogLen = MATERIAL_CATALOG.length;

  const { nextCases, nextCatalog, stats } = applyImportToState(SEED_AUDITS, MATERIAL_CATALOG, {
    fileName: 'teste.xlsx',
    targetCaseId: firstCase.id,
    importMode: 'merge',
    catalogItems: [
      { ...MATERIAL_CATALOG[0], avgLeadTimeDays: 99 },
      {
        nmCode: 'NM-NOVO-01',
        description: 'Anel de vedação',
        material: 'AISI 316L',
        materialClass: 'Inox',
        normRef: 'API 6A',
        densityKgDm3: 8.0,
        requiredTests: 'Cert. 3.1',
        origin: 'Nacional',
        avgLeadTimeDays: 20,
      },
    ],
    bomItems: [
      {
        pn: 'PN-999',
        drawingRef: 'DWG-999',
        position: '01',
        nmCode: 'NM-NOVO-01',
        description: 'Anel importado',
        material: 'AISI 316L',
        materialClass: 'Inox',
        normRef: 'API 6A',
        dimensions: 'Ø100',
        unitVolumeDm3: 2.5,
        densityKgDm3: 8.0,
        quantity: 8,
        testsRequired: 'Cert. 3.1',
        coatingOrWeld: 'N/A',
        origin: 'Nacional',
        leadTimeDays: 20,
        ocNumber: '',
        ocStatus: 'Pendente',
      },
    ],
    findings: [],
    tdpRows: [],
  });

  assert.equal(MATERIAL_CATALOG.length, origCatalogLen);
  assert.equal(nextCatalog.length, origCatalogLen + 1);
  assert.equal(nextCatalog.find((m) => m.nmCode === existingNm)?.avgLeadTimeDays, 99);
  assert.equal(stats.catalogAdded, 1);
  assert.equal(stats.catalogUpdated, 1);
  assert.equal(stats.bomAdded, 1);
  assert.equal(stats.totalAffected, 3);
  assert.equal(nextCases[0].bomItems.length, firstCase.bomItems.length + 1);
});

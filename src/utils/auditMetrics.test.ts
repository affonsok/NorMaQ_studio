import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsvContent,
  calcBomItemTotalWeightKg,
  calcBomItemUnitWeightKg,
  collectActionItems,
  filterCases,
  gerarEmailRevisaoTdp,
  getCaseMetrics,
  getDaysUntilDeadline,
  getPortfolioSummary,
  validateNewAuditInput,
} from './auditMetrics';
import { SEED_AUDITS } from '../data/seedAudits';

test('BOM weight calculation uses unit volume and material density accurately', () => {
  const plate = { unitVolumeDm3: 36.58, densityKgDm3: 7.85, quantity: 6 };
  assert.equal(calcBomItemUnitWeightKg(plate), 287.15);
  assert.equal(calcBomItemTotalWeightKg(plate), 1722.9);
});

test('getCaseMetrics counts duplicates, out-of-scope docs, scope additionals, and total BOM weight', () => {
  const xt = getCaseMetrics(SEED_AUDITS[0]);
  assert.equal(xt.status, 'nao_conforme');
  assert.equal(xt.duplicateDocsCount, 1);
  assert.equal(xt.outOfScopeDocsCount, 1);
  assert.equal(xt.missingDocsCount, 1);
  assert.equal(xt.scopeAdditionalsCount, 4);
  assert.equal(xt.importedItemsCount, 1);
  assert.ok(xt.totalBomWeightKg > 3000);

  const udh = getCaseMetrics(SEED_AUDITS[2]);
  assert.equal(udh.status, 'conforme');
  assert.equal(udh.openActionItems, 0);
});

test('getDaysUntilDeadline computes remaining review days for 3-day window', () => {
  assert.equal(getDaysUntilDeadline('2026-12-20', '2026-12-18'), 2);
  assert.equal(getDaysUntilDeadline('2026-12-19', '2026-12-18'), 1);
});

test('getPortfolioSummary aggregates POs, urgent deadlines, and owner queues', () => {
  const summary = getPortfolioSummary(SEED_AUDITS);
  assert.equal(summary.totalCases, 3);
  assert.equal(summary.nonConformCases, 2);
  assert.equal(summary.conformCases, 1);
  assert.equal(summary.urgentDeadlinesCount, 2);
  assert.equal(summary.byOwner['Custos / Contratos'], 2);
});

test('collectActionItems filters by recordKind (TQ/RNC/Adicional) and owner', () => {
  const tqs = collectActionItems(SEED_AUDITS, { kind: 'TQ', state: 'pendentes' });
  assert.equal(tqs.length, 3);
  const rncs = collectActionItems(SEED_AUDITS, { kind: 'RNC', state: 'pendentes' });
  assert.equal(rncs.length, 1);
  assert.equal(rncs[0].finding.recordCode, 'RNC-011');
});

test('gerarEmailRevisaoTdp creates structured email with PO, TDP, record codes, and missing docs', () => {
  const email = gerarEmailRevisaoTdp(SEED_AUDITS[0]);
  assert.match(email, /PO-4500192840/);
  assert.match(email, /TDP-XT-REV19/);
  assert.match(email, /ADD-019/);
  assert.match(email, /RNC-011/);
  assert.match(email, /Part_Info_PN-806_Rev07\.xlsx/);
});

test('buildCsvContent uses semicolon delimiter and escapes quoted fields', () => {
  const csv = buildCsvContent(['PN', 'Descrição'], [['PN-806', 'Chapa 1/2"; teste']]);
  assert.equal(csv, 'PN;Descrição\nPN-806;"Chapa 1/2""; teste"');
});

test('validateNewAuditInput checks PO, title, client, and both revisions', () => {
  assert.equal(
    validateNewAuditInput({
      poCode: '',
      title: '',
      clientName: '',
      baseDocs: [{ text: '' }],
      newRevDocs: [{ text: '' }],
    }).length,
    5
  );
  assert.equal(
    validateNewAuditInput({
      poCode: 'PO-123',
      title: 'Spool Inox 4"',
      clientName: 'Baker Hughes',
      baseDocs: [{ text: 'Rev 1' }],
      newRevDocs: [{ text: 'Rev 2' }],
    }).length,
    0
  );
});

test('filterCases searches by PO code and client name', () => {
  assert.equal(filterCases(SEED_AUDITS, { query: '4500198012' }).length, 1);
  assert.equal(filterCases(SEED_AUDITS, { status: 'conforme' }).length, 1);
});

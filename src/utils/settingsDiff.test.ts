import assert from 'node:assert/strict';
import test from 'node:test';
import type { AuditLogEntry } from '../types/audit';
import {
  DEFAULT_APP_SETTINGS,
  diffFields,
  filterAuditLog,
  parseSnapshot,
  serializeSnapshot,
} from './settingsDiff.ts';

test('diffFields detecta apenas campos alterados com rótulos amigáveis', () => {
  const changes = diffFields(
    { defaultReviewDays: 3, currentOperator: 'Maria Gestora', rovToleranceMm: 0.01 },
    { defaultReviewDays: 5, currentOperator: 'Maria Gestora', rovToleranceMm: 0.02 },
    {
      defaultReviewDays: 'Janela padrão (dias)',
      currentOperator: 'Responsável',
      rovToleranceMm: 'Tolerância ROV (mm)',
    }
  );
  assert.equal(changes.length, 2);
  assert.deepEqual(changes[0], { field: 'Janela padrão (dias)', before: '3', after: '5' });
  assert.deepEqual(changes[1], { field: 'Tolerância ROV (mm)', before: '0.01', after: '0.02' });
});

test('parseSnapshot suporta tanto formato completo {cases, settings, catalog} quanto legado array', () => {
  const serialized = serializeSnapshot({
    cases: [],
    settings: { ...DEFAULT_APP_SETTINGS, defaultReviewDays: 7 },
    catalog: [],
  });
  const parsed = parseSnapshot(serialized, DEFAULT_APP_SETTINGS, []);
  assert.ok(parsed);
  assert.equal(parsed?.settings.defaultReviewDays, 7);

  const legacy = parseSnapshot(JSON.stringify([{ id: 'c-1' }]), DEFAULT_APP_SETTINGS, []);
  assert.ok(legacy);
  assert.equal(legacy?.cases.length, 1);
  assert.equal(legacy?.settings.defaultReviewDays, 3);
});

test('filterAuditLog filtra por categoria, autor, rollback e busca em campos alterados', () => {
  const entries: AuditLogEntry[] = [
    {
      id: '1',
      timestamp: '2026-12-18 11:00',
      actor: 'Maria Gestora',
      poCode: 'PO-1',
      action: 'Prazo alterado',
      detail: 'Atualizou limite',
      category: 'projeto',
      changes: [{ field: 'Prazo de contestação', before: '2026-12-20', after: '2026-12-24' }],
      canRestore: true,
      snapshotJson: '{}',
    },
    {
      id: '2',
      timestamp: '2026-12-18 11:10',
      actor: 'Doc Control',
      poCode: 'PO-2',
      action: 'Arquivo recebido',
      detail: 'Subiu desenho',
      category: 'documento',
      canRestore: false,
    },
  ];
  assert.equal(filterAuditLog(entries, { category: 'projeto' }).length, 1);
  assert.equal(filterAuditLog(entries, { actor: 'Doc Control' }).length, 1);
  assert.equal(filterAuditLog(entries, { onlyReversible: true }).length, 1);
  assert.equal(filterAuditLog(entries, { query: '2026-12-24' }).length, 1);
  assert.equal(filterAuditLog(entries, { query: 'inexistente' }).length, 0);
});

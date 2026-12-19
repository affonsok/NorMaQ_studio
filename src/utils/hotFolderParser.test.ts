import assert from 'node:assert/strict';
import test from 'node:test';
import type { AuditCase, HotFolderProject } from '../types/audit';
import {
  buildAuditCaseFromAnalysis,
  classifyCategoryRole,
  computeFolderFingerprint,
  extractProjectHints,
  getHotFolderProjectSyncState,
  sanitizePathSegment,
} from './hotFolderParser.ts';

test('classifyCategoryRole identifica pastas de negociação, validação e apoio', () => {
  assert.equal(classifyCategoryRole('01_Negociacao_Venda'), 'negociacao');
  assert.equal(classifyCategoryRole('Proposta Comercial'), 'negociacao');
  assert.equal(classifyCategoryRole('Orçamento Pré-contrato'), 'negociacao');
  assert.equal(classifyCategoryRole('02_Validacao_Pedido'), 'validacao');
  assert.equal(classifyCategoryRole('TDP_Rev04_Kickoff'), 'validacao');
  assert.equal(classifyCategoryRole('Desenhos_Referencia'), 'apoio');
});

test('sanitizePathSegment remove traversal e caracteres inseguros', () => {
  assert.equal(sanitizePathSegment('..'), '');
  assert.equal(sanitizePathSegment('...'), '');
  const sanitized = sanitizePathSegment('PO-4500123/../../etc');
  assert.ok(!sanitized.includes('..') && !sanitized.includes('/'));
  assert.ok(sanitized.startsWith('PO-4500123') && sanitized.endsWith('etc'));
  assert.equal(sanitizePathSegment('01_Negociacao_Venda'), '01_Negociacao_Venda');
  assert.equal(sanitizePathSegment('   '), '');
});

test('extractProjectHints extrai P.O., nome amigável e código TDP', () => {
  const hints = extractProjectHints('PO-4500215900_Manifold_Subsea_Rev02');
  assert.equal(hints.poCodeHint, 'PO-4500215900');
  assert.equal(hints.displayName, 'Manifold Subsea Rev02');
  assert.equal(hints.tdpCodeHint, 'TDP-5900-REV02');
});

test('computeFolderFingerprint é determinístico independente da ordem', () => {
  const a = [
    { relativePath: '01/a.txt', size: 120, updatedAt: '2026-12-18T10:00:00Z' },
    { relativePath: '02/b.txt', size: 240, updatedAt: '2026-12-18T10:01:00Z' },
  ];
  const b = [...a].reverse();
  assert.equal(computeFolderFingerprint(a), computeFolderFingerprint(b));
});

test('getHotFolderProjectSyncState detecta pendente, analisada e atualizada', () => {
  const project: HotFolderProject = {
    folderName: 'PO-4500999000_Teste',
    displayName: 'Teste',
    poCodeHint: 'PO-4500999000',
    tdpCodeHint: 'TDP-9000',
    detectedAt: '2026-12-18T10:00:00Z',
    updatedAt: '2026-12-18T10:00:00Z',
    totalFiles: 2,
    fingerprint: 'fp-11111111-2',
    categories: [],
  };
  assert.equal(getHotFolderProjectSyncState(project, []).status, 'pendente');

  const analyzedCase: AuditCase = buildAuditCaseFromAnalysis({
    poCode: 'PO-4500999000',
    title: 'Teste',
    clientName: 'Cliente X',
    norms: ['API 6A'],
    baseDocs: [{ name: 'proposta.txt', category: '01_Negociacao' }],
    newRevDocs: [{ name: 'pedido.txt', category: '02_Validacao' }],
    payload: {
      summary: 'Resumo',
      missingDocuments: [],
      findings: [],
      specChecks: [],
    },
    hotFolderName: project.folderName,
    hotFolderFingerprint: 'fp-11111111-2',
  });

  assert.equal(getHotFolderProjectSyncState(project, [analyzedCase]).status, 'analisada');
  assert.equal(
    getHotFolderProjectSyncState({ ...project, fingerprint: 'fp-22222222-3' }, [analyzedCase]).status,
    'atualizada'
  );
});

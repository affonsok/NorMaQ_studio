import { useEffect, useMemo, useState } from 'react';
import { Cpu, Download, FileSpreadsheet, Plus, ShieldCheck, Users } from 'lucide-react';
import {
  ALL_USER_ROLES,
  ROLE_LABELS,
  type AuditTrailEntry,
  type AuthUser,
  type BomEquipment,
  type ProjectBaseline,
  type ProjectSummary,
  type UserRole,
} from '../../types/platform';
import { platformApi, type TransactionalImportItem } from '../../utils/platformApi';
import { DataImporterPanel } from '../DataImporterPanel';
import { AiProvidersAdminPanel } from './AiProvidersAdminPanel';

interface GovernanceViewProps {
  currentUser: AuthUser;
  users: AuthUser[];
  projects: ProjectSummary[];
  activeProjectId: string;
  onRefreshUsers: () => Promise<void>;
  onImported: (projectId: string) => Promise<void>;
}

const ASSIGNABLE_ROLES: UserRole[] = ALL_USER_ROLES.filter((r) => r !== 'SUPER_ADMIN');

export function GovernanceView({
  currentUser,
  users,
  projects,
  activeProjectId,
  onRefreshUsers,
  onImported,
}: GovernanceViewProps) {
  const [tab, setTab] = useState<'trilha' | 'rbac' | 'ia' | 'importador'>('trilha');
  const [entries, setEntries] = useState<AuditTrailEntry[]>([]);
  const [search, setSearch] = useState('');

  // Importer target state (PostgreSQL transaction)
  const [targetProjectId, setTargetProjectId] = useState<string>(activeProjectId || projects[0]?.id || '');
  const [bomList, setBomList] = useState<BomEquipment[]>([]);
  const [baselineList, setBaselineList] = useState<ProjectBaseline[]>([]);
  const [targetEquipmentId, setTargetEquipmentId] = useState<string>('');
  const [targetBaselineId, setTargetBaselineId] = useState<string>('');
  const [importFeedback, setImportFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
    insertedIds?: string[];
  } | null>(null);

  // Admin create user form
  const isAdmin = currentUser.role === 'SUPER_ADMIN';
  const [newUserOpen, setNewUserOpen] = useState(false);
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState<UserRole>('ENGENHARIA_PROJETO');
  const [uDept, setUDept] = useState('Engenharia');
  const [userFeedback, setUserFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadAuditLogs = () => {
    platformApi.getAuditTrail(150).then(setEntries).catch(() => {});
  };

  useEffect(() => {
    loadAuditLogs();
  }, []);

  useEffect(() => {
    if (!targetProjectId && projects[0]?.id) {
      setTargetProjectId(projects[0].id);
    }
  }, [projects, targetProjectId]);

  useEffect(() => {
    if (!targetProjectId) {
      setBomList([]);
      setBaselineList([]);
      return;
    }
    setTargetEquipmentId('');
    setTargetBaselineId('');
    Promise.all([
      platformApi.getBom(targetProjectId),
      platformApi.listBaselines(targetProjectId),
    ])
      .then(([boms, bls]) => {
        setBomList(boms);
        setBaselineList(bls);
      })
      .catch(() => {
        setBomList([]);
        setBaselineList([]);
      });
  }, [targetProjectId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.action.toLowerCase().includes(q) ||
        e.actorName.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        e.entityType.toLowerCase().includes(q)
    );
  }, [entries, search]);

  const exportCsv = () => {
    const header = ['Timestamp', 'Usuário', 'Perfil', 'Ação', 'Entidade', 'Resumo', 'Hash Anterior', 'Hash Integridade'];
    const lines = [
      header.join(';'),
      ...filtered.map((e) =>
        [
          e.timestamp,
          e.actorName,
          e.actorRole,
          e.action,
          `${e.entityType}:${e.entityId}`,
          `"${e.summary.replace(/"/g, '""')}"`,
          e.prevHash || '',
          e.integrityHash,
        ].join(';')
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trilha_auditoria_normaq_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserFeedback(null);
    try {
      const created = await platformApi.createUser({
        name: uName,
        email: uEmail,
        password: uPass,
        role: uRole,
        department: uDept,
      });
      setUName('');
      setUEmail('');
      setUPass('');
      setNewUserOpen(false);
      await onRefreshUsers();
      loadAuditLogs();
      setUserFeedback({ kind: 'ok', text: `Usuário "${created.email}" criado com perfil ${created.role}.` });
    } catch (err) {
      setUserFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Erro ao criar usuário.' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-line pb-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">Governança, Trilha Imutável & RBAC</h1>
          <p className="text-xs text-ink-muted">
            Log append-only encadeado com SHA-256 (PostgreSQL), gestão de contas e importador transacional Excel/Word.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md border border-line bg-surface-muted p-0.5">
          {(
            [
              { id: 'trilha', label: 'Trilha de Auditoria', icon: ShieldCheck },
              { id: 'rbac', label: 'Usuários & RBAC', icon: Users },
              { id: 'ia', label: 'IA & Copilot', icon: Cpu },
              { id: 'importador', label: 'Importador Excel/Word', icon: FileSpreadsheet },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium ${
                  tab === t.id ? 'bg-surface text-ink border border-line shadow-xs' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {tab === 'trilha' && (
        <div className="rounded-lg border border-line bg-surface overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2.5">
            <input
              type="text"
              placeholder="Filtrar por ação, usuário ou resumo…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-full sm:w-80 rounded border border-line-strong bg-canvas px-2.5 text-xs"
            />
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-line-strong bg-surface px-3 text-xs font-medium hover:bg-canvas"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </button>
          </div>

          <div className="overflow-x-auto max-h-[540px] overflow-y-auto diff-scroll">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-surface-muted border-b border-line font-mono text-[10px] uppercase text-ink-muted">
                <tr>
                  <th className="px-3 py-2">Data / Hora</th>
                  <th className="px-3 py-2">Responsável</th>
                  <th className="px-3 py-2">Ação</th>
                  <th className="px-3 py-2">Resumo</th>
                  <th className="px-3 py-2">Hash Encadeado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((e) => (
                  <tr key={e.id} className="hover:bg-canvas">
                    <td className="px-3 py-2 font-mono text-[10px] text-ink-muted whitespace-nowrap">
                      {new Date(e.timestamp).toLocaleString('pt-BR')}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="font-medium text-ink">{e.actorName}</div>
                      <div className="font-mono text-[10px] text-ink-muted">{e.actorRole}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">
                        {e.action}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-ink-secondary min-w-[260px]">{e.summary}</td>
                    <td
                      className="px-3 py-2 font-mono text-[10px] text-ink-muted whitespace-nowrap"
                      title={`entry_hash: ${e.integrityHash}${e.prevHash ? `\nprev_hash: ${e.prevHash}` : ''}`}
                    >
                      {e.integrityHash.slice(0, 14)}…
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-xs text-ink-muted">
                      Nenhum registro encontrado na trilha de auditoria.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'rbac' && (
        <div className="rounded-lg border border-line bg-surface overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">Contas Cadastradas & Controle de Acesso (RBAC)</h2>
              <p className="text-xs text-ink-muted">
                As permissões por perfil e por projeto são validadas exclusivamente no servidor em cada requisição.
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setNewUserOpen((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
              >
                <Plus className="h-3.5 w-3.5" />
                Novo Usuário
              </button>
            )}
          </div>

          {userFeedback && (
            <div
              className={`border-b border-line px-4 py-2 text-xs ${
                userFeedback.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-danger'
              }`}
            >
              {userFeedback.text}
            </div>
          )}

          {newUserOpen && isAdmin && (
            <form onSubmit={handleCreateUser} className="border-b border-line bg-canvas p-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="Nome completo"
                  value={uName}
                  onChange={(e) => setUName(e.target.value)}
                  className="h-8 rounded border border-line-strong bg-surface px-2.5 text-xs"
                />
                <input
                  type="email"
                  required
                  placeholder="email@empresa.com.br"
                  value={uEmail}
                  onChange={(e) => setUEmail(e.target.value)}
                  className="h-8 rounded border border-line-strong bg-surface px-2.5 text-xs"
                />
                <input
                  type="password"
                  required
                  minLength={10}
                  placeholder="Senha inicial (mín. 10 caracteres)"
                  value={uPass}
                  onChange={(e) => setUPass(e.target.value)}
                  className="h-8 rounded border border-line-strong bg-surface px-2.5 text-xs"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <select
                  value={uRole}
                  onChange={(e) => setURole(e.target.value as UserRole)}
                  className="h-8 rounded border border-line-strong bg-surface px-2 text-xs"
                >
                  {currentUser.role === 'SUPER_ADMIN' && (
                    <option value="SUPER_ADMIN">{ROLE_LABELS.SUPER_ADMIN}</option>
                  )}
                  {ASSIGNABLE_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Departamento"
                  value={uDept}
                  onChange={(e) => setUDept(e.target.value)}
                  className="h-8 rounded border border-line-strong bg-surface px-2.5 text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setNewUserOpen(false)}
                    className="h-8 rounded border border-line px-3 text-xs text-ink-secondary"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="h-8 rounded bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
                  >
                    Cadastrar Conta
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="divide-y divide-line">
            {users.map((u) => {
              const active = u.id === currentUser.id;
              return (
                <div key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div>
                    <div className="font-semibold text-ink">
                      {u.name}
                      {active && (
                        <span className="ml-2 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                          Você
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-ink-muted">
                      {u.email} · {u.department}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded border border-line bg-surface-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-ink">
                      {ROLE_LABELS[u.role] || u.role}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] ${
                        u.active
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-red-200 bg-red-50 text-danger'
                      }`}
                    >
                      {u.active ? 'Ativo' : 'Inativo'}
                    </span>
                  </div>
                </div>
              );
            })}
            {users.length === 0 && (
              <div className="px-4 py-8 text-center text-xs text-ink-muted">
                Nenhum usuário visível para o seu perfil atual.
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'ia' && <AiProvidersAdminPanel currentUser={currentUser} />}

      {tab === 'importador' && (
        <div className="space-y-3">
          <div className="rounded-lg border border-line bg-surface p-4 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">Destino da Importação (Transação PostgreSQL)</h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Selecione o projeto, equipamento BOM e baseline de destino antes de importar. Todos os requisitos são validados e gravados em transação única (<span className="font-mono">BEGIN … COMMIT</span>) com rollback automático em caso de erro.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-ink-secondary mb-1">Projeto</label>
                <select
                  value={targetProjectId}
                  onChange={(e) => setTargetProjectId(e.target.value)}
                  className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-secondary mb-1">
                  Componente BOM (opcional)
                </label>
                <select
                  value={targetEquipmentId}
                  onChange={(e) => setTargetEquipmentId(e.target.value)}
                  className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
                >
                  <option value="">Sem vínculo direto</option>
                  {bomList.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-secondary mb-1">
                  Baseline (opcional)
                </label>
                <select
                  value={targetBaselineId}
                  onChange={(e) => setTargetBaselineId(e.target.value)}
                  className="h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-xs"
                >
                  <option value="">Não atualizar baseline existente</option>
                  {baselineList.map((bl) => (
                    <option key={bl.id} value={bl.id}>
                      {bl.name} ({bl.requirementCount} req.)
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {importFeedback && (
            <div
              className={`rounded-md border px-3 py-2.5 text-xs ${
                importFeedback.kind === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-danger'
              }`}
            >
              <div>{importFeedback.text}</div>
              {importFeedback.insertedIds && importFeedback.insertedIds.length > 0 && (
                <div className="mt-1 font-mono text-[10px] text-emerald-900 break-all">
                  IDs inseridos: {importFeedback.insertedIds.slice(0, 12).join(', ')}
                  {importFeedback.insertedIds.length > 12 ? ` (+${importFeedback.insertedIds.length - 12})` : ''}
                </div>
              )}
            </div>
          )}

          <div className="rounded-lg border border-line bg-surface p-4">
            <DataImporterPanel
              cases={[]}
              onApplyImport={async (payload) => {
                if (!targetProjectId) {
                  const msg = 'Selecione um projeto de destino antes de confirmar a importação.';
                  setImportFeedback({ kind: 'err', text: msg });
                  throw new Error(msg);
                }

                const items: TransactionalImportItem[] = [];

                for (const c of payload.catalogItems) {
                  items.push({
                    code: c.nmCode ? `CAT-${c.nmCode}` : undefined,
                    title: `[Catálogo NM] ${c.description}`,
                    text: `Material: ${c.material}. Classe: ${c.materialClass || 'Geral'}. Norma: ${c.normRef || 'N/A'}. Ensaios exigidos: ${c.requiredTests || 'Conforme norma'}. Origem: ${c.origin}.`,
                    category: 'Catálogo NM',
                    sourceDocCode: c.normRef || null,
                    verificationMethod: 'Certificado',
                    obligation: 'mandatoria',
                    status: 'CONFORME',
                  });
                }

                for (const b of payload.bomItems) {
                  items.push({
                    code: b.pn ? `BOM-${b.pn}` : undefined,
                    title: `[BOM] ${b.description}`,
                    text: `Qtd: ${b.quantity}. Material: ${b.material || 'N/A'}. Dimensões: ${b.dimensions || 'N/A'}. Norma: ${b.normRef || 'N/A'}. Ensaios: ${b.testsRequired || 'Padrão'}.`,
                    category: 'Materiais / BOM',
                    sourceDocCode: b.normRef || null,
                    verificationMethod: 'Inspeção',
                    obligation: 'mandatoria',
                    status: 'CONFORME',
                  });
                }

                for (const f of payload.findings) {
                  items.push({
                    code: f.recordCode ? `FND-${f.recordCode}` : undefined,
                    title: `[${f.recordKind}] ${f.title}`,
                    text: `${f.description || f.title}${f.specRule ? ` | Regra: ${f.specRule}` : ''}`,
                    category: f.recordKind,
                    sourceDocCode: f.clauseRef || null,
                    verificationMethod: 'Análise',
                    obligation: 'mandatoria',
                    status: f.type === 'conforme' ? 'CONFORME' : 'NAO_CONFORME',
                  });
                }

                for (const t of payload.tdpRows) {
                  items.push({
                    code: t.pn ? `TDP-${t.pn}-${t.currentRev}` : undefined,
                    title: `[TDP] ${t.equipmentName} (${t.previousRev} → ${t.currentRev})`,
                    text: t.changesSummary || `Revisão documental de ${t.previousRev} para ${t.currentRev}. Status: ${t.status}.`,
                    category: 'Controle TDP',
                    sourceDocVersion: t.currentRev,
                    verificationMethod: 'Análise',
                    obligation: 'mandatoria',
                    status: t.status === 'Liberado' ? 'CONFORME' : 'PARCIALMENTE_CONFORME',
                  });
                }

                if (items.length === 0) {
                  const msg = 'Nenhum item selecionado pôde ser convertido em requisito válido.';
                  setImportFeedback({ kind: 'err', text: msg });
                  throw new Error(msg);
                }

                const res = await platformApi.importRequirementsToProject(targetProjectId, {
                  fileName: payload.fileName,
                  equipmentId: targetEquipmentId || null,
                  baselineId: targetBaselineId || null,
                  items,
                });

                loadAuditLogs();
                await onImported(targetProjectId);

                setImportFeedback({
                  kind: 'ok',
                  text: `Importação transacional concluída em PostgreSQL: ${res.insertedCount} requisito(s) gravado(s)${
                    res.skippedDuplicates.length > 0
                      ? ` · ${res.skippedDuplicates.length} duplicado(s) ignorado(s): ${res.skippedDuplicates.slice(0, 6).join(', ')}`
                      : ''
                  }.`,
                  insertedIds: res.insertedIds,
                });

                return {
                  catalogAdded: payload.catalogItems.length,
                  catalogUpdated: 0,
                  bomAdded: payload.bomItems.length,
                  bomUpdated: 0,
                  findingsAdded: payload.findings.length,
                  findingsUpdated: 0,
                  tdpAdded: payload.tdpRows.length,
                  tdpUpdated: 0,
                  totalAffected: res.insertedCount,
                };
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

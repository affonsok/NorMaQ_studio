import { Check, RotateCcw, Save } from 'lucide-react';
import { useState } from 'react';
import type {
  AppSettings,
  AuditCase,
  AuditFinding,
  BomItem,
  ImportApplyPayload,
  ImportApplyStats,
  MaterialCatalogItem,
  MaterialOrigin,
  OwnerRole,
  RecordKind,
  Severity,
  TdpRow,
  TdpRowStatus,
} from '../types/audit';
import {
  calcBomItemTotalWeightKg,
  formatNumberBR,
} from '../utils/auditMetrics';
import { DEFAULT_APP_SETTINGS } from '../utils/settingsDiff';
import { DataImporterPanel } from './DataImporterPanel';

type SettingsTab = 'globais' | 'projetos' | 'materiais' | 'pendencias' | 'tdp_catalogo' | 'importar';

interface SettingsViewProps {
  settings: AppSettings;
  cases: AuditCase[];
  catalog: MaterialCatalogItem[];
  onSaveGlobalSettings: (next: AppSettings) => void;
  onUpdateProjectVars: (caseId: string, patch: Partial<AuditCase>) => void;
  onUpdateBomItem: (caseId: string, itemId: string, patch: Partial<BomItem>) => void;
  onUpdateFindingVars: (caseId: string, findingId: string, patch: Partial<AuditFinding>) => void;
  onUpdateTdpRow: (caseId: string, rowId: string, patch: Partial<TdpRow>) => void;
  onUpdateCatalogItem: (nmCode: string, patch: Partial<MaterialCatalogItem>) => void;
  onApplyImport: (payload: ImportApplyPayload) => ImportApplyStats;
}

const OWNERS: OwnerRole[] = [
  'Custos / Contratos',
  'Gestor de Projeto',
  'Qualidade',
  'Soldagem',
  'Pintura',
  'Fabricação',
  'Doc Control',
  'Cliente',
];

const SEVERITIES: Severity[] = ['critica', 'alta', 'media', 'baixa'];
const RECORD_KINDS: RecordKind[] = ['Adicional', 'TQ', 'RNC', 'Alerta'];
const OC_STATUSES: Array<BomItem['ocStatus']> = ['Comprado', 'Cotação', 'Pendente', 'Revisar OC'];
const ORIGINS: MaterialOrigin[] = ['Nacional', 'Importado'];
const TDP_STATUSES: TdpRowStatus[] = [
  'Liberado',
  'Em análise',
  'Aguardando TQ',
  'Adicional de escopo',
  'Obsoleto',
];

export function SettingsView({
  settings,
  cases,
  catalog,
  onSaveGlobalSettings,
  onUpdateProjectVars,
  onUpdateBomItem,
  onUpdateFindingVars,
  onUpdateTdpRow,
  onUpdateCatalogItem,
  onApplyImport,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('globais');
  const [globalDraft, setGlobalDraft] = useState<AppSettings>(settings);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [projectDrafts, setProjectDrafts] = useState<Record<string, Partial<AuditCase>>>({});
  const [bomDrafts, setBomDrafts] = useState<Record<string, Partial<BomItem>>>({});
  const [findingDrafts, setFindingDrafts] = useState<Record<string, Partial<AuditFinding>>>({});
  const [tdpDrafts, setTdpDrafts] = useState<Record<string, Partial<TdpRow>>>({});
  const [catalogDrafts, setCatalogDrafts] = useState<Record<string, Partial<MaterialCatalogItem>>>({});

  const flashSaved = (label: string) => {
    setSavedNotice(`${label} — registrado no Log de auditoria com opção de rollback.`);
    window.setTimeout(() => {
      setSavedNotice((cur) => (cur?.startsWith(label) ? null : cur));
    }, 4000);
  };

  const handleGlobalSave = () => {
    onSaveGlobalSettings({
      ...globalDraft,
      defaultReviewDays: Math.max(1, Number(globalDraft.defaultReviewDays) || 3),
      rovToleranceMm: Math.max(0.001, Number(globalDraft.rovToleranceMm) || 0.01),
      weightAlertPercent: Math.max(0.1, Number(globalDraft.weightAlertPercent) || 2),
      importedLeadTimeAlertDays: Math.max(1, Number(globalDraft.importedLeadTimeAlertDays) || 30),
      currentOperator: globalDraft.currentOperator.trim() || 'Maria Gestora',
    });
    flashSaved('Parâmetros globais salvos');
  };

  const handleResetGlobalDraft = () => {
    setGlobalDraft(DEFAULT_APP_SETTINGS);
  };

  const allBomEntries = cases.flatMap((c) => c.bomItems.map((item) => ({ c, item })));
  const allFindingEntries = cases.flatMap((c) => c.findings.map((f) => ({ c, f })));
  const allTdpEntries = cases.flatMap((c) => c.tdpRows.map((row) => ({ c, row })));

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#0F172A]">
          Configurações & variáveis
        </h1>
        <p className="mt-1.5 text-sm text-[#64748B]">
          Altere prazos, datas, valores contratuais, quantidades, densidades, lead times e parâmetros globais. Toda gravação registra o valor anterior, o novo valor, o responsável e um ponto de rollback no Log de auditoria.
        </p>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Seções de configuração"
        className="flex items-center gap-6 border-b border-[#E2E6EC] overflow-x-auto"
      >
        {(
          [
            { id: 'globais', label: 'Parâmetros globais' },
            { id: 'projetos', label: `Projetos e prazos (${cases.length})` },
            { id: 'materiais', label: `Materiais / BOM (${allBomEntries.length})` },
            { id: 'pendencias', label: `TQ / RNC / Adicionais (${allFindingEntries.length})` },
            { id: 'tdp_catalogo', label: `TDP & Catálogo NM (${allTdpEntries.length + catalog.length})` },
            { id: 'importar', label: 'Importar Excel / Word' },
          ] as Array<{ id: SettingsTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => {
              setActiveTab(tab.id);
              setSavedNotice(null);
            }}
            className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'border-[#1D4ED8] text-[#1D4ED8]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {savedNotice && (
        <div
          role="status"
          className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg px-4 py-3 flex items-center gap-2 text-xs text-[#166534]"
        >
          <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{savedNotice}</span>
        </div>
      )}

      {/* TAB 1: PARÂMETROS GLOBAIS */}
      {activeTab === 'globais' && (
        <section className="bg-white border border-[#E2E6EC] rounded-lg p-6 space-y-6">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Regras padrão de auditoria e identificação do responsável
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Estes valores orientam os prazos de revisão, alertas críticos e o autor gravado em cada entrada do log.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            <div>
              <label htmlFor="cfg-operator" className="block text-xs font-medium text-[#334155] mb-1">
                Responsável ativo (autor no log)
              </label>
              <input
                id="cfg-operator"
                type="text"
                value={globalDraft.currentOperator}
                onChange={(e) =>
                  setGlobalDraft((prev) => ({ ...prev, currentOperator: e.target.value }))
                }
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>

            <div>
              <label htmlFor="cfg-review-days" className="block text-xs font-medium text-[#334155] mb-1">
                Janela padrão de contestação (dias)
              </label>
              <input
                id="cfg-review-days"
                type="number"
                min={1}
                max={90}
                value={globalDraft.defaultReviewDays}
                onChange={(e) =>
                  setGlobalDraft((prev) => ({
                    ...prev,
                    defaultReviewDays: Number(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>

            <div>
              <label htmlFor="cfg-rov-tol" className="block text-xs font-medium text-[#334155] mb-1">
                Tolerância crítica ROV (mm)
              </label>
              <input
                id="cfg-rov-tol"
                type="number"
                step="0.005"
                min={0.001}
                value={globalDraft.rovToleranceMm}
                onChange={(e) =>
                  setGlobalDraft((prev) => ({
                    ...prev,
                    rovToleranceMm: Number(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>

            <div>
              <label htmlFor="cfg-weight-pct" className="block text-xs font-medium text-[#334155] mb-1">
                Alerta de variação de peso (%)
              </label>
              <input
                id="cfg-weight-pct"
                type="number"
                step="0.5"
                min={0.1}
                value={globalDraft.weightAlertPercent}
                onChange={(e) =>
                  setGlobalDraft((prev) => ({
                    ...prev,
                    weightAlertPercent: Number(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>

            <div>
              <label htmlFor="cfg-leadtime" className="block text-xs font-medium text-[#334155] mb-1">
                Alerta lead time importado (dias)
              </label>
              <input
                id="cfg-leadtime"
                type="number"
                min={1}
                value={globalDraft.importedLeadTimeAlertDays}
                onChange={(e) =>
                  setGlobalDraft((prev) => ({
                    ...prev,
                    importedLeadTimeAlertDays: Number(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>

            <div>
              <label htmlFor="cfg-end-client" className="block text-xs font-medium text-[#334155] mb-1">
                Cliente final padrão
              </label>
              <input
                id="cfg-end-client"
                type="text"
                value={globalDraft.defaultEndClient}
                onChange={(e) =>
                  setGlobalDraft((prev) => ({ ...prev, defaultEndClient: e.target.value }))
                }
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>

            <div className="md:col-span-2 lg:col-span-3">
              <label htmlFor="cfg-sig" className="block text-xs font-medium text-[#334155] mb-1">
                Assinatura padrão dos e-mails de notificação
              </label>
              <input
                id="cfg-sig"
                type="text"
                value={globalDraft.emailSignature}
                onChange={(e) =>
                  setGlobalDraft((prev) => ({ ...prev, emailSignature: e.target.value }))
                }
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#E2E6EC]">
            <button
              type="button"
              onClick={handleResetGlobalDraft}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#334155] border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Restaurar padrões
            </button>
            <button
              type="button"
              onClick={handleGlobalSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              Salvar parâmetros globais
            </button>
          </div>
        </section>
      )}

      {/* TAB 2: PROJETOS, PRAZOS E VALORES */}
      {activeTab === 'projetos' && (
        <div className="space-y-4">
          {cases.map((c) => {
            const draft = { ...c, ...projectDrafts[c.id] };
            const isDirty = Boolean(projectDrafts[c.id]);

            return (
              <section key={c.id} className="bg-white border border-[#E2E6EC] rounded-lg p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#E2E6EC]">
                  <div>
                    <h2 className="text-sm font-semibold text-[#0F172A]">{c.title}</h2>
                    <p className="font-mono text-xs text-[#64748B] mt-0.5 tabular-nums">
                      {c.poCode} · {c.tdpCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!isDirty}
                    onClick={() => {
                      const patch = projectDrafts[c.id];
                      if (!patch) return;
                      onUpdateProjectVars(c.id, patch);
                      setProjectDrafts((prev) => {
                        const next = { ...prev };
                        delete next[c.id];
                        return next;
                      });
                      flashSaved(`Projeto ${c.poCode} atualizado`);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 rounded-md whitespace-nowrap cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    Salvar alterações
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">P.O.</label>
                    <input
                      type="text"
                      value={draft.poCode}
                      onChange={(e) =>
                        setProjectDrafts((p) => ({
                          ...p,
                          [c.id]: { ...p[c.id], poCode: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 font-mono border border-[#CBD2DC] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">Centro de custo</label>
                    <input
                      type="text"
                      value={draft.costCenter}
                      onChange={(e) =>
                        setProjectDrafts((p) => ({
                          ...p,
                          [c.id]: { ...p[c.id], costCenter: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 border border-[#CBD2DC] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">Valor contratual (R$)</label>
                    <input
                      type="number"
                      min={0}
                      step="100"
                      value={draft.contractValue}
                      onChange={(e) =>
                        setProjectDrafts((p) => ({
                          ...p,
                          [c.id]: { ...p[c.id], contractValue: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-[#CBD2DC] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">Responsável</label>
                    <input
                      type="text"
                      value={draft.analystName}
                      onChange={(e) =>
                        setProjectDrafts((p) => ({
                          ...p,
                          [c.id]: { ...p[c.id], analystName: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 border border-[#CBD2DC] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">Data recebimento</label>
                    <input
                      type="date"
                      value={draft.receivedAt}
                      onChange={(e) =>
                        setProjectDrafts((p) => ({
                          ...p,
                          [c.id]: { ...p[c.id], receivedAt: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 font-mono border border-[#CBD2DC] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">Prazo contestação</label>
                    <input
                      type="date"
                      value={draft.reviewDeadline}
                      onChange={(e) =>
                        setProjectDrafts((p) => ({
                          ...p,
                          [c.id]: { ...p[c.id], reviewDeadline: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 font-mono border border-[#CBD2DC] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">Cliente direto</label>
                    <input
                      type="text"
                      value={draft.clientName}
                      onChange={(e) =>
                        setProjectDrafts((p) => ({
                          ...p,
                          [c.id]: { ...p[c.id], clientName: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 border border-[#CBD2DC] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">Cliente final</label>
                    <input
                      type="text"
                      value={draft.endClient}
                      onChange={(e) =>
                        setProjectDrafts((p) => ({
                          ...p,
                          [c.id]: { ...p[c.id], endClient: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 border border-[#CBD2DC] rounded-md"
                    />
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* TAB 3: MATERIAIS / BOM */}
      {activeTab === 'materiais' && (
        <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[1040px]">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                  <th className="py-3 px-4">P.O. / PN / NM</th>
                  <th className="py-3 px-3">Qtd</th>
                  <th className="py-3 px-3">Vol. (dm³)</th>
                  <th className="py-3 px-3">Dens. (kg/dm³)</th>
                  <th className="py-3 px-3 text-right">Peso calc.</th>
                  <th className="py-3 px-3">Origem</th>
                  <th className="py-3 px-3">Lead time (d)</th>
                  <th className="py-3 px-3">OC / Status</th>
                  <th className="py-3 px-4 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC]">
                {allBomEntries.map(({ c, item }) => {
                  const key = `${c.id}:${item.id}`;
                  const draft = { ...item, ...bomDrafts[key] };
                  const isDirty = Boolean(bomDrafts[key]);
                  const calcKg = calcBomItemTotalWeightKg(draft);

                  return (
                    <tr key={key} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-mono font-semibold text-[#0F172A]">{item.nmCode}</p>
                        <p className="text-[11px] text-[#64748B] font-mono">
                          {c.poCode} · {item.pn}
                        </p>
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="number"
                          min={1}
                          value={draft.quantity}
                          aria-label={`Quantidade ${item.nmCode}`}
                          onChange={(e) =>
                            setBomDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], quantity: Number(e.target.value) },
                            }))
                          }
                          className="w-16 px-2 py-1 font-mono tabular-nums border border-[#CBD2DC] rounded-md"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="number"
                          step="0.1"
                          min={0.01}
                          value={draft.unitVolumeDm3}
                          aria-label={`Volume ${item.nmCode}`}
                          onChange={(e) =>
                            setBomDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], unitVolumeDm3: Number(e.target.value) },
                            }))
                          }
                          className="w-20 px-2 py-1 font-mono tabular-nums border border-[#CBD2DC] rounded-md"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="number"
                          step="0.01"
                          min={0.1}
                          value={draft.densityKgDm3}
                          aria-label={`Densidade ${item.nmCode}`}
                          onChange={(e) =>
                            setBomDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], densityKgDm3: Number(e.target.value) },
                            }))
                          }
                          className="w-20 px-2 py-1 font-mono tabular-nums border border-[#CBD2DC] rounded-md"
                        />
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                        {formatNumberBR(calcKg, 1)} kg
                      </td>
                      <td className="py-3 px-3">
                        <select
                          value={draft.origin}
                          aria-label={`Origem ${item.nmCode}`}
                          onChange={(e) =>
                            setBomDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], origin: e.target.value as MaterialOrigin },
                            }))
                          }
                          className="px-2 py-1 border border-[#CBD2DC] rounded-md bg-white"
                        >
                          {ORIGINS.map((o) => (
                            <option key={o} value={o}>{o}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="number"
                          min={0}
                          value={draft.leadTimeDays}
                          aria-label={`Lead time ${item.nmCode}`}
                          onChange={(e) =>
                            setBomDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], leadTimeDays: Number(e.target.value) },
                            }))
                          }
                          className="w-16 px-2 py-1 font-mono tabular-nums border border-[#CBD2DC] rounded-md"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={draft.ocNumber}
                            placeholder="OC"
                            aria-label={`Ordem de compra ${item.nmCode}`}
                            onChange={(e) =>
                              setBomDrafts((p) => ({
                                ...p,
                                [key]: { ...p[key], ocNumber: e.target.value },
                              }))
                            }
                            className="w-24 px-2 py-1 font-mono border border-[#CBD2DC] rounded-md"
                          />
                          <select
                            value={draft.ocStatus}
                            aria-label={`Status OC ${item.nmCode}`}
                            onChange={(e) =>
                              setBomDrafts((p) => ({
                                ...p,
                                [key]: {
                                  ...p[key],
                                  ocStatus: e.target.value as BomItem['ocStatus'],
                                },
                              }))
                            }
                            className="px-2 py-1 border border-[#CBD2DC] rounded-md bg-white"
                          >
                            {OC_STATUSES.map((s) => (
                              <option key={s} value={s}>{s}</option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={!isDirty}
                          onClick={() => {
                            const patch = bomDrafts[key];
                            if (!patch) return;
                            onUpdateBomItem(c.id, item.id, patch);
                            setBomDrafts((p) => {
                              const next = { ...p };
                              delete next[key];
                              return next;
                            });
                            flashSaved(`Material ${item.nmCode} atualizado`);
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-35 rounded-md cursor-pointer"
                        >
                          Salvar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: PENDÊNCIAS TQ / RNC / ADICIONAIS */}
      {activeTab === 'pendencias' && (
        <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[1040px]">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                  <th className="py-3 px-4">Código / P.O.</th>
                  <th className="py-3 px-3">Tipo</th>
                  <th className="py-3 px-3">Severidade</th>
                  <th className="py-3 px-3">Setor</th>
                  <th className="py-3 px-3">Prazo</th>
                  <th className="py-3 px-3">Impacto custo</th>
                  <th className="py-3 px-3">Impacto prazo</th>
                  <th className="py-3 px-4 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC]">
                {allFindingEntries.map(({ c, f }) => {
                  const key = `${c.id}:${f.id}`;
                  const draft = { ...f, ...findingDrafts[key] };
                  const isDirty = Boolean(findingDrafts[key]);

                  return (
                    <tr key={key} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4">
                        <p className="font-mono font-semibold text-[#0F172A]">{f.recordCode}</p>
                        <p className="text-[11px] text-[#64748B] truncate max-w-[220px]" title={f.title}>
                          {c.poCode} · {f.title}
                        </p>
                      </td>
                      <td className="py-3 px-3">
                        <select
                          value={draft.recordKind}
                          onChange={(e) =>
                            setFindingDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], recordKind: e.target.value as RecordKind },
                            }))
                          }
                          className="px-2 py-1 border border-[#CBD2DC] rounded-md bg-white"
                        >
                          {RECORD_KINDS.map((k) => (
                            <option key={k} value={k}>{k}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-3">
                        <select
                          value={draft.severity}
                          onChange={(e) =>
                            setFindingDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], severity: e.target.value as Severity },
                            }))
                          }
                          className="px-2 py-1 border border-[#CBD2DC] rounded-md bg-white"
                        >
                          {SEVERITIES.map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-3">
                        <select
                          value={draft.owner}
                          onChange={(e) =>
                            setFindingDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], owner: e.target.value as OwnerRole },
                            }))
                          }
                          className="px-2 py-1 border border-[#CBD2DC] rounded-md bg-white"
                        >
                          {OWNERS.map((o) => (
                            <option key={o} value={o}>{o}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="date"
                          value={draft.dueDate}
                          onChange={(e) =>
                            setFindingDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], dueDate: e.target.value },
                            }))
                          }
                          className="px-2 py-1 font-mono border border-[#CBD2DC] rounded-md"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="text"
                          value={draft.costImpactEstimate || ''}
                          placeholder="+R$ ..."
                          onChange={(e) =>
                            setFindingDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], costImpactEstimate: e.target.value },
                            }))
                          }
                          className="w-36 px-2 py-1 border border-[#CBD2DC] rounded-md"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="text"
                          value={draft.leadTimeImpact || ''}
                          placeholder="+15 dias"
                          onChange={(e) =>
                            setFindingDrafts((p) => ({
                              ...p,
                              [key]: { ...p[key], leadTimeImpact: e.target.value },
                            }))
                          }
                          className="w-28 px-2 py-1 border border-[#CBD2DC] rounded-md"
                        />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={!isDirty}
                          onClick={() => {
                            const patch = findingDrafts[key];
                            if (!patch) return;
                            onUpdateFindingVars(c.id, f.id, patch);
                            setFindingDrafts((p) => {
                              const next = { ...p };
                              delete next[key];
                              return next;
                            });
                            flashSaved(`Item ${f.recordCode} atualizado`);
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-35 rounded-md cursor-pointer"
                        >
                          Salvar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 5: TDP & CATÁLOGO NM */}
      {activeTab === 'tdp_catalogo' && (
        <div className="space-y-6">
          <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E6EC]">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Linhas de controle TDP (datas, pesos e status)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse min-w-[900px]">
                <thead>
                  <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                    <th className="py-3 px-4">P.O. / PN</th>
                    <th className="py-3 px-3">Recebido em</th>
                    <th className="py-3 px-3">Prazo limite</th>
                    <th className="py-3 px-3">Peso ant. (kg)</th>
                    <th className="py-3 px-3">Peso atual (kg)</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6EC]">
                  {allTdpEntries.map(({ c, row }) => {
                    const key = `${c.id}:${row.id}`;
                    const draft = { ...row, ...tdpDrafts[key] };
                    const isDirty = Boolean(tdpDrafts[key]);

                    return (
                      <tr key={key} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <p className="font-mono font-semibold text-[#0F172A]">{row.pn}</p>
                          <p className="text-[11px] text-[#64748B] font-mono">{c.poCode}</p>
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="date"
                            value={draft.receivedAt}
                            onChange={(e) =>
                              setTdpDrafts((p) => ({
                                ...p,
                                [key]: { ...p[key], receivedAt: e.target.value },
                              }))
                            }
                            className="px-2 py-1 font-mono border border-[#CBD2DC] rounded-md"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="date"
                            value={draft.deadlineAt}
                            onChange={(e) =>
                              setTdpDrafts((p) => ({
                                ...p,
                                [key]: { ...p[key], deadlineAt: e.target.value },
                              }))
                            }
                            className="px-2 py-1 font-mono border border-[#CBD2DC] rounded-md"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="number"
                            value={draft.weightPrevKg}
                            onChange={(e) =>
                              setTdpDrafts((p) => ({
                                ...p,
                                [key]: { ...p[key], weightPrevKg: Number(e.target.value) },
                              }))
                            }
                            className="w-24 px-2 py-1 font-mono tabular-nums border border-[#CBD2DC] rounded-md"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="number"
                            value={draft.weightCurrKg}
                            onChange={(e) =>
                              setTdpDrafts((p) => ({
                                ...p,
                                [key]: { ...p[key], weightCurrKg: Number(e.target.value) },
                              }))
                            }
                            className="w-24 px-2 py-1 font-mono tabular-nums border border-[#CBD2DC] rounded-md"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <select
                            value={draft.status}
                            onChange={(e) =>
                              setTdpDrafts((p) => ({
                                ...p,
                                [key]: { ...p[key], status: e.target.value as TdpRowStatus },
                              }))
                            }
                            className="px-2 py-1 border border-[#CBD2DC] rounded-md bg-white"
                          >
                            {TDP_STATUSES.map((s) => (
                              <option key={s} value={s}>{s}</option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={!isDirty}
                            onClick={() => {
                              const patch = tdpDrafts[key];
                              if (!patch) return;
                              onUpdateTdpRow(c.id, row.id, patch);
                              setTdpDrafts((p) => {
                                const next = { ...p };
                                delete next[key];
                                return next;
                              });
                              flashSaved(`TDP ${row.pn} atualizado`);
                            }}
                            className="px-2.5 py-1 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-35 rounded-md cursor-pointer"
                          >
                            Salvar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E6EC]">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Catálogo de referência NM (densidades e lead times médios)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse min-w-[820px]">
                <thead>
                  <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                    <th className="py-3 px-4">NM / Material</th>
                    <th className="py-3 px-3">Densidade (kg/dm³)</th>
                    <th className="py-3 px-3">Origem padrão</th>
                    <th className="py-3 px-3">Lead time médio (d)</th>
                    <th className="py-3 px-3">Ensaios exigidos</th>
                    <th className="py-3 px-4 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6EC]">
                  {catalog.map((cat) => {
                    const draft = { ...cat, ...catalogDrafts[cat.nmCode] };
                    const isDirty = Boolean(catalogDrafts[cat.nmCode]);
                    return (
                      <tr key={cat.nmCode} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 px-4">
                          <p className="font-mono font-semibold text-[#0F172A]">{cat.nmCode}</p>
                          <p className="text-[11px] text-[#64748B]">{cat.material}</p>
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="number"
                            step="0.01"
                            min={0.1}
                            value={draft.densityKgDm3}
                            onChange={(e) =>
                              setCatalogDrafts((p) => ({
                                ...p,
                                [cat.nmCode]: {
                                  ...p[cat.nmCode],
                                  densityKgDm3: Number(e.target.value),
                                },
                              }))
                            }
                            className="w-20 px-2 py-1 font-mono tabular-nums border border-[#CBD2DC] rounded-md"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <select
                            value={draft.origin}
                            onChange={(e) =>
                              setCatalogDrafts((p) => ({
                                ...p,
                                [cat.nmCode]: {
                                  ...p[cat.nmCode],
                                  origin: e.target.value as MaterialOrigin,
                                },
                              }))
                            }
                            className="px-2 py-1 border border-[#CBD2DC] rounded-md bg-white"
                          >
                            {ORIGINS.map((o) => (
                              <option key={o} value={o}>{o}</option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="number"
                            min={1}
                            value={draft.avgLeadTimeDays}
                            onChange={(e) =>
                              setCatalogDrafts((p) => ({
                                ...p,
                                [cat.nmCode]: {
                                  ...p[cat.nmCode],
                                  avgLeadTimeDays: Number(e.target.value),
                                },
                              }))
                            }
                            className="w-20 px-2 py-1 font-mono tabular-nums border border-[#CBD2DC] rounded-md"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="text"
                            value={draft.requiredTests}
                            onChange={(e) =>
                              setCatalogDrafts((p) => ({
                                ...p,
                                [cat.nmCode]: {
                                  ...p[cat.nmCode],
                                  requiredTests: e.target.value,
                                },
                              }))
                            }
                            className="w-56 px-2 py-1 border border-[#CBD2DC] rounded-md"
                          />
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={!isDirty}
                            onClick={() => {
                              const patch = catalogDrafts[cat.nmCode];
                              if (!patch) return;
                              onUpdateCatalogItem(cat.nmCode, patch);
                              setCatalogDrafts((p) => {
                                const next = { ...p };
                                delete next[cat.nmCode];
                                return next;
                              });
                              flashSaved(`Catálogo ${cat.nmCode} atualizado`);
                            }}
                            className="px-2.5 py-1 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-35 rounded-md cursor-pointer"
                          >
                            Salvar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 6: IMPORTADOR EXCEL / WORD */}
      {activeTab === 'importar' && (
        <DataImporterPanel cases={cases} onApplyImport={onApplyImport} />
      )}
    </div>
  );
}

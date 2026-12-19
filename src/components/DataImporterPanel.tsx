import {
  AlertTriangle,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type {
  AuditCase,
  ImportApplyPayload,
  ImportApplyStats,
  ImportEntityKind,
  ImportMode,
  ParsedImportPayload,
} from '../types/audit';
import { calcBomItemTotalWeightKg, formatNumberBR } from '../utils/auditMetrics';
import { countTotalParsedItems } from '../utils/importParser';
import { platformApi } from '../utils/platformApi';

interface DataImporterPanelProps {
  cases: AuditCase[];
  onApplyImport: (payload: ImportApplyPayload) => ImportApplyStats | Promise<ImportApplyStats>;
}

const KIND_LABELS: Record<ImportEntityKind | 'desconhecido', string> = {
  catalog: 'Catálogo NM',
  bom: 'Materiais / BOM',
  finding: 'TQ / RNC / Adicionais',
  tdp: 'Controle TDP',
  desconhecido: 'Não classificada',
};

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

export function DataImporterPanel({ cases, onApplyImport }: DataImporterPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [classifyingAi, setClassifyingAi] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedImportPayload | null>(null);
  const [previewSection, setPreviewSection] = useState<ImportEntityKind>('catalog');
  const [targetCaseId, setTargetCaseId] = useState<string>(cases[0]?.id || '');
  const [importMode, setImportMode] = useState<ImportMode>('merge');
  const [applyResult, setApplyResult] = useState<{
    fileName: string;
    stats: ImportApplyStats;
  } | null>(null);

  const [selectedCatalog, setSelectedCatalog] = useState<Record<number, boolean>>({});
  const [selectedBom, setSelectedBom] = useState<Record<number, boolean>>({});
  const [selectedFindings, setSelectedFindings] = useState<Record<number, boolean>>({});
  const [selectedTdp, setSelectedTdp] = useState<Record<number, boolean>>({});

  const initSelections = (data: ParsedImportPayload) => {
    const makeAllTrue = (len: number) => {
      const map: Record<number, boolean> = {};
      for (let i = 0; i < len; i += 1) map[i] = true;
      return map;
    };
    setSelectedCatalog(makeAllTrue(data.catalogItems.length));
    setSelectedBom(makeAllTrue(data.bomItems.length));
    setSelectedFindings(makeAllTrue(data.findings.length));
    setSelectedTdp(makeAllTrue(data.tdpRows.length));

    if (data.catalogItems.length > 0) setPreviewSection('catalog');
    else if (data.bomItems.length > 0) setPreviewSection('bom');
    else if (data.findings.length > 0) setPreviewSection('finding');
    else if (data.tdpRows.length > 0) setPreviewSection('tdp');
  };

  const handleFile = async (file: File) => {
    setError(null);
    setApplyResult(null);
    setParsing(true);
    try {
      const contentBase64 = await readFileAsBase64(file);
      const data = await platformApi.parseImportFile(file.name, contentBase64);
      setParsed(data);
      initSelections(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha de comunicação ao ler arquivo.');
      setParsed(null);
    } finally {
      setParsing(false);
    }
  };

  const handleClassifyWithAi = async () => {
    if (!parsed?.rawTextPreview) return;
    setError(null);
    setClassifyingAi(true);
    try {
      const data = await platformApi.classifyImportWithAi(parsed.fileName, parsed.rawTextPreview);
      const nextParsed: ParsedImportPayload = {
        ...parsed,
        mode: 'ia',
        warnings: [],
        catalogItems: data.catalogItems || [],
        bomItems: data.bomItems || [],
        findings: data.findings || [],
        tdpRows: data.tdpRows || [],
      };
      setParsed(nextParsed);
      initSelections(nextParsed);
      if (countTotalParsedItems(nextParsed) === 0) {
        setError('A IA analisou o texto, mas não encontrou registros compatíveis de Catálogo NM, BOM, TQ/RNC ou TDP.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao classificar com IA.');
    } finally {
      setClassifyingAi(false);
    }
  };

  const chosenCatalog = (parsed?.catalogItems || []).filter((_, i) => selectedCatalog[i]);
  const chosenBom = (parsed?.bomItems || []).filter((_, i) => selectedBom[i]);
  const chosenFindings = (parsed?.findings || []).filter((_, i) => selectedFindings[i]);
  const chosenTdp = (parsed?.tdpRows || []).filter((_, i) => selectedTdp[i]);
  const totalSelected =
    chosenCatalog.length + chosenBom.length + chosenFindings.length + chosenTdp.length;

  const toggleAll = (kind: ImportEntityKind, checked: boolean) => {
    if (!parsed) return;
    const fill = (len: number) => {
      const m: Record<number, boolean> = {};
      for (let i = 0; i < len; i += 1) m[i] = checked;
      return m;
    };
    if (kind === 'catalog') setSelectedCatalog(fill(parsed.catalogItems.length));
    if (kind === 'bom') setSelectedBom(fill(parsed.bomItems.length));
    if (kind === 'finding') setSelectedFindings(fill(parsed.findings.length));
    if (kind === 'tdp') setSelectedTdp(fill(parsed.tdpRows.length));
  };

  const handleConfirmImport = async () => {
    if (!parsed || totalSelected === 0) return;
    setError(null);
    try {
      const resolvedTarget = targetCaseId || cases[0]?.id || '';
      const stats = await onApplyImport({
        fileName: parsed.fileName,
        targetCaseId: resolvedTarget,
        importMode,
        catalogItems: chosenCatalog,
        bomItems: chosenBom,
        findings: chosenFindings,
        tdpRows: chosenTdp,
      });
      setApplyResult({ fileName: parsed.fileName, stats });
      setParsed(null);
      if (inputRef.current) inputRef.current.value = '';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao gravar importação no banco de dados.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Template Downloads */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Importador de Excel (.xlsx / .csv) e Word (.docx)
            </h2>
            <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
              Suba planilhas ou documentos já estruturados com classificações de <strong>Catálogo NM</strong>, <strong>Materiais / BOM</strong>, <strong>TQ / RNC / Adicionais</strong> e <strong>Controle TDP</strong>. O sistema lê automaticamente cada aba ou tabela, permite revisar antes de aplicar e cria um ponto de rollback no Log de auditoria.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                platformApi
                  .downloadImportTemplate('xlsx')
                  .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao baixar modelo.'))
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD2DC] hover:bg-[#F8FAFC] rounded-md whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Modelo Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={() =>
                platformApi
                  .downloadImportTemplate('csv')
                  .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao baixar modelo CSV.'))
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD2DC] hover:bg-[#F8FAFC] rounded-md whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Modelo CSV
            </button>
          </div>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) void handleFile(dropped);
          }}
          className={`border border-dashed rounded-lg px-6 py-8 text-center transition-colors ${
            dragging
              ? 'border-[#1D4ED8] bg-[#EEF2FF]'
              : 'border-[#CBD2DC] bg-[#F8FAFC] hover:border-[#94A3B8]'
          }`}
        >
          <input
            ref={inputRef}
            id="cfg-import-file"
            type="file"
            accept=".xlsx,.csv,.docx"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
            }}
            className="sr-only"
          />

          <div className="flex flex-col items-center gap-3">
            {parsing ? (
              <Loader2 className="w-6 h-6 text-[#1D4ED8] animate-spin" aria-hidden="true" />
            ) : (
              <div className="flex items-center gap-2 text-[#475569]">
                <FileSpreadsheet className="w-5 h-5" aria-hidden="true" />
                <FileText className="w-5 h-5" aria-hidden="true" />
              </div>
            )}
            <div className="space-y-1">
              <p className="text-sm font-medium text-[#0F172A]">
                {parsing
                  ? 'Lendo e classificando arquivo...'
                  : 'Arraste seu arquivo Excel ou Word aqui'}
              </p>
              <p className="text-xs text-[#64748B]">
                Aceita <span className="font-mono">.xlsx</span>, <span className="font-mono">.csv</span> e <span className="font-mono">.docx</span> (máximo 10 MB). Documentos livres em Word podem ser classificados com IA.
              </p>
            </div>
            <button
              type="button"
              disabled={parsing}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Selecionar arquivo
            </button>
          </div>
        </div>
      </section>

      {/* Error */}
      {error && (
        <div
          role="alert"
          className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-[#991B1B]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Success Result */}
      {applyResult && (
        <div
          role="status"
          className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg px-5 py-4 space-y-1.5 text-xs text-[#166534]"
        >
          <div className="flex items-center gap-2 font-semibold">
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Importação concluída: {applyResult.stats.totalAffected} registro(s) aplicado(s) de &ldquo;{applyResult.fileName}&rdquo;.
            </span>
          </div>
          <p className="pl-6 leading-relaxed">
            Catálogo NM: +{applyResult.stats.catalogAdded} novo(s), {applyResult.stats.catalogUpdated} atualizado(s) ·{' '}
            BOM: +{applyResult.stats.bomAdded} novo(s), {applyResult.stats.bomUpdated} atualizado(s) ·{' '}
            TQ/RNC/Add: +{applyResult.stats.findingsAdded} novo(s), {applyResult.stats.findingsUpdated} atualizado(s) ·{' '}
            TDP: +{applyResult.stats.tdpAdded} novo(s), {applyResult.stats.tdpUpdated} atualizado(s). Ponto de rollback salvo no Log de auditoria.
          </p>
        </div>
      )}

      {/* Preview & Classification Review */}
      {parsed && (
        <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          {/* File summary header */}
          <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#F8FAFC]">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-[#0F172A] truncate">
                  {parsed.fileName}
                </p>
                <span className="font-mono text-[11px] uppercase px-1.5 py-0.5 border border-[#CBD2DC] rounded text-[#475569] bg-white">
                  .{parsed.fileKind}
                </span>
                <span className="text-[11px] font-medium text-[#1D4ED8]">
                  {parsed.mode === 'ia' ? 'Classificado com IA' : 'Leitura estruturada'}
                </span>
              </div>
              {parsed.sheets.length > 0 && (
                <p className="text-xs text-[#64748B]">
                  {parsed.sheets
                    .map((s) => `${s.name} → ${KIND_LABELS[s.detectedKind]} (${s.rowCount})`)
                    .join(' · ')}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {parsed.rawTextPreview && (
                <button
                  type="button"
                  disabled={classifyingAi}
                  onClick={() => void handleClassifyWithAi()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-white border border-[#BFDBFE] hover:bg-[#EEF2FF] disabled:opacity-50 rounded-md cursor-pointer"
                >
                  {classifyingAi ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {classifyingAi ? 'Classificando...' : 'Classificar com IA'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setParsed(null);
                  if (inputRef.current) inputRef.current.value = '';
                }}
                className="px-3 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD2DC] hover:bg-[#F1F5F9] rounded-md cursor-pointer"
              >
                Descartar
              </button>
            </div>
          </div>

          {/* Warnings */}
          {parsed.warnings.length > 0 && (
            <div className="px-6 py-3 bg-[#FFFBEB] border-b border-[#FDE68A] space-y-1">
              {parsed.warnings.map((w, idx) => (
                <p key={idx} className="text-xs text-[#92400E] flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{w}</span>
                </p>
              ))}
            </div>
          )}

          {/* Controls: Target P.O. + Merge Mode + Apply */}
          <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="flex flex-col sm:flex-row sm:items-end gap-4">
              <div>
                <label
                  htmlFor="imp-target-case"
                  className="block text-[11px] font-medium text-[#475569] mb-1"
                >
                  Projeto destino (itens sem P.O. explícita)
                </label>
                <select
                  id="imp-target-case"
                  value={targetCaseId}
                  onChange={(e) => setTargetCaseId(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#0F172A] min-w-[240px]"
                >
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.poCode} — {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="imp-mode"
                  className="block text-[11px] font-medium text-[#475569] mb-1"
                >
                  Ao encontrar código já existente
                </label>
                <select
                  id="imp-mode"
                  value={importMode}
                  onChange={(e) => setImportMode(e.target.value as ImportMode)}
                  className="px-3 py-1.5 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#0F172A]"
                >
                  <option value="merge">Mesclar e atualizar existentes</option>
                  <option value="append">Manter atuais e adicionar só novos</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              disabled={totalSelected === 0}
              onClick={handleConfirmImport}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              Aplicar importação ({totalSelected})
            </button>
          </div>

          {/* Classification Tabs */}
          {countTotalParsedItems(parsed) > 0 && (
            <>
              <div className="px-6 flex items-center gap-6 border-b border-[#E2E6EC] overflow-x-auto">
                {(
                  [
                    { id: 'catalog', label: `Catálogo NM (${chosenCatalog.length}/${parsed.catalogItems.length})` },
                    { id: 'bom', label: `Materiais / BOM (${chosenBom.length}/${parsed.bomItems.length})` },
                    { id: 'finding', label: `TQ / RNC / Add (${chosenFindings.length}/${parsed.findings.length})` },
                    { id: 'tdp', label: `TDP (${chosenTdp.length}/${parsed.tdpRows.length})` },
                  ] as Array<{ id: ImportEntityKind; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPreviewSection(tab.id)}
                    className={`py-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      previewSection === tab.id
                        ? 'border-[#1D4ED8] text-[#1D4ED8]'
                        : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="overflow-x-auto">
                {previewSection === 'catalog' && (
                  <table className="w-full text-xs border-collapse min-w-[820px]">
                    <thead>
                      <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                        <th className="py-2.5 px-4 w-10">
                          <input
                            type="checkbox"
                            aria-label="Selecionar todos do catálogo NM"
                            checked={
                              parsed.catalogItems.length > 0 &&
                              chosenCatalog.length === parsed.catalogItems.length
                            }
                            onChange={(e) => toggleAll('catalog', e.target.checked)}
                          />
                        </th>
                        <th className="py-2.5 px-3">Código NM</th>
                        <th className="py-2.5 px-3">Descrição / Material</th>
                        <th className="py-2.5 px-3">Norma</th>
                        <th className="py-2.5 px-3 text-right">Dens. (kg/dm³)</th>
                        <th className="py-2.5 px-3">Origem</th>
                        <th className="py-2.5 px-3 text-right">Lead time</th>
                        <th className="py-2.5 px-4">Ensaios</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E6EC]">
                      {parsed.catalogItems.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-[#64748B]">
                            Nenhum item classificado como Catálogo NM neste arquivo.
                          </td>
                        </tr>
                      ) : (
                        parsed.catalogItems.map((item, idx) => (
                          <tr key={`${item.nmCode}-${idx}`} className="hover:bg-[#F8FAFC]">
                            <td className="py-2.5 px-4">
                              <input
                                type="checkbox"
                                aria-label={`Incluir ${item.nmCode}`}
                                checked={Boolean(selectedCatalog[idx])}
                                onChange={(e) =>
                                  setSelectedCatalog((p) => ({ ...p, [idx]: e.target.checked }))
                                }
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-[#0F172A]">
                              {item.nmCode}
                            </td>
                            <td className="py-2.5 px-3">
                              <p className="text-[#0F172A]">{item.description}</p>
                              <p className="text-[11px] text-[#64748B]">{item.material}</p>
                            </td>
                            <td className="py-2.5 px-3 text-[#475569]">{item.normRef}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {formatNumberBR(item.densityKgDm3, 2)}
                            </td>
                            <td className="py-2.5 px-3 text-[#475569]">{item.origin}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {item.avgLeadTimeDays} d
                            </td>
                            <td className="py-2.5 px-4 text-[#475569]">{item.requiredTests}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {previewSection === 'bom' && (
                  <table className="w-full text-xs border-collapse min-w-[860px]">
                    <thead>
                      <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                        <th className="py-2.5 px-4 w-10">
                          <input
                            type="checkbox"
                            aria-label="Selecionar todos de Materiais / BOM"
                            checked={
                              parsed.bomItems.length > 0 &&
                              chosenBom.length === parsed.bomItems.length
                            }
                            onChange={(e) => toggleAll('bom', e.target.checked)}
                          />
                        </th>
                        <th className="py-2.5 px-3">P.O. / PN / Pos.</th>
                        <th className="py-2.5 px-3">NM / Descrição</th>
                        <th className="py-2.5 px-3 text-right">Qtd</th>
                        <th className="py-2.5 px-3 text-right">Peso calc.</th>
                        <th className="py-2.5 px-3">Origem</th>
                        <th className="py-2.5 px-3">OC</th>
                        <th className="py-2.5 px-4">Status OC</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E6EC]">
                      {parsed.bomItems.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-[#64748B]">
                            Nenhum item classificado como Materiais / BOM neste arquivo.
                          </td>
                        </tr>
                      ) : (
                        parsed.bomItems.map((item, idx) => (
                          <tr key={`${item.nmCode}-${idx}`} className="hover:bg-[#F8FAFC]">
                            <td className="py-2.5 px-4">
                              <input
                                type="checkbox"
                                aria-label={`Incluir BOM ${item.nmCode}`}
                                checked={Boolean(selectedBom[idx])}
                                onChange={(e) =>
                                  setSelectedBom((p) => ({ ...p, [idx]: e.target.checked }))
                                }
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                              <p className="text-[#0F172A]">{item.pn} · pos. {item.position}</p>
                              <p className="text-[11px] text-[#64748B]">
                                {item.poCode || 'Projeto destino'}
                              </p>
                            </td>
                            <td className="py-2.5 px-3">
                              <p className="font-mono font-semibold text-[#0F172A]">{item.nmCode}</p>
                              <p className="text-[11px] text-[#64748B]">{item.description}</p>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {item.quantity}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {formatNumberBR(calcBomItemTotalWeightKg(item), 1)} kg
                            </td>
                            <td className="py-2.5 px-3 text-[#475569]">{item.origin}</td>
                            <td className="py-2.5 px-3 font-mono text-[#475569]">
                              {item.ocNumber || '—'}
                            </td>
                            <td className="py-2.5 px-4 text-[#475569]">{item.ocStatus}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {previewSection === 'finding' && (
                  <table className="w-full text-xs border-collapse min-w-[860px]">
                    <thead>
                      <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                        <th className="py-2.5 px-4 w-10">
                          <input
                            type="checkbox"
                            aria-label="Selecionar todos de TQ / RNC / Adicionais"
                            checked={
                              parsed.findings.length > 0 &&
                              chosenFindings.length === parsed.findings.length
                            }
                            onChange={(e) => toggleAll('finding', e.target.checked)}
                          />
                        </th>
                        <th className="py-2.5 px-3">Código / Tipo</th>
                        <th className="py-2.5 px-3">Título</th>
                        <th className="py-2.5 px-3">Severidade</th>
                        <th className="py-2.5 px-3">Setor</th>
                        <th className="py-2.5 px-3">Prazo</th>
                        <th className="py-2.5 px-4">Impactos</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E6EC]">
                      {parsed.findings.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-[#64748B]">
                            Nenhum item classificado como TQ / RNC / Adicional neste arquivo.
                          </td>
                        </tr>
                      ) : (
                        parsed.findings.map((f, idx) => (
                          <tr key={`${f.recordCode}-${idx}`} className="hover:bg-[#F8FAFC]">
                            <td className="py-2.5 px-4">
                              <input
                                type="checkbox"
                                aria-label={`Incluir ${f.recordCode}`}
                                checked={Boolean(selectedFindings[idx])}
                                onChange={(e) =>
                                  setSelectedFindings((p) => ({ ...p, [idx]: e.target.checked }))
                                }
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                              <p className="font-semibold text-[#0F172A]">{f.recordCode}</p>
                              <p className="text-[11px] text-[#64748B]">{f.recordKind}</p>
                            </td>
                            <td className="py-2.5 px-3">
                              <p className="text-[#0F172A]">{f.title}</p>
                              <p className="text-[11px] text-[#64748B]">
                                {f.poCode || 'Projeto destino'} · {f.pnRef}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 text-[#475569]">{f.severity}</td>
                            <td className="py-2.5 px-3 text-[#475569]">{f.owner}</td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#475569]">
                              {f.dueDate}
                            </td>
                            <td className="py-2.5 px-4 text-[#475569]">
                              {[f.costImpactEstimate, f.leadTimeImpact].filter(Boolean).join(' · ') || '—'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {previewSection === 'tdp' && (
                  <table className="w-full text-xs border-collapse min-w-[820px]">
                    <thead>
                      <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                        <th className="py-2.5 px-4 w-10">
                          <input
                            type="checkbox"
                            aria-label="Selecionar todas as linhas TDP"
                            checked={
                              parsed.tdpRows.length > 0 &&
                              chosenTdp.length === parsed.tdpRows.length
                            }
                            onChange={(e) => toggleAll('tdp', e.target.checked)}
                          />
                        </th>
                        <th className="py-2.5 px-3">PN / Equipamento</th>
                        <th className="py-2.5 px-3">Revisões</th>
                        <th className="py-2.5 px-3">Prazo limite</th>
                        <th className="py-2.5 px-3 text-right">Peso ant. → atual</th>
                        <th className="py-2.5 px-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E6EC]">
                      {parsed.tdpRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#64748B]">
                            Nenhuma linha classificada como Controle TDP neste arquivo.
                          </td>
                        </tr>
                      ) : (
                        parsed.tdpRows.map((row, idx) => (
                          <tr key={`${row.pn}-${idx}`} className="hover:bg-[#F8FAFC]">
                            <td className="py-2.5 px-4">
                              <input
                                type="checkbox"
                                aria-label={`Incluir TDP ${row.pn}`}
                                checked={Boolean(selectedTdp[idx])}
                                onChange={(e) =>
                                  setSelectedTdp((p) => ({ ...p, [idx]: e.target.checked }))
                                }
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <p className="font-mono font-semibold text-[#0F172A]">{row.pn}</p>
                              <p className="text-[11px] text-[#64748B]">
                                {row.equipmentName} · {row.poCode || 'Projeto destino'}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[#475569]">
                              {row.previousRev} → {row.currentRev}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#475569]">
                              {row.deadlineAt}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#475569]">
                              {formatNumberBR(row.weightPrevKg, 0)} → {formatNumberBR(row.weightCurrKg, 0)} kg
                            </td>
                            <td className="py-2.5 px-4 text-[#475569]">{row.status}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

import { Download, Plus, Search } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { MATERIAL_CATALOG } from '../data/seedAudits';
import type { AuditCase, BomItem, MaterialCatalogItem, MaterialOrigin } from '../types/audit';
import {
  buildCsvContent,
  calcBomItemTotalWeightKg,
  calcBomItemUnitWeightKg,
  formatNumberBR,
} from '../utils/auditMetrics';

interface MaterialsViewProps {
  cases: AuditCase[];
  catalog?: MaterialCatalogItem[];
  onAddBomItem: (projectId: string, item: BomItem) => void;
}

type MaterialsTab = 'bom' | 'catalogo';

function triggerCsvDownload(filename: string, content: string) {
  const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function MaterialsView({ cases, catalog = MATERIAL_CATALOG, onAddBomItem }: MaterialsViewProps) {
  const [activeTab, setActiveTab] = useState<MaterialsTab>('bom');
  const [poFilter, setPoFilter] = useState<string>('todos');
  const [originFilter, setOriginFilter] = useState<'todos' | MaterialOrigin>('todos');
  const [query, setQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);

  const [newProjectId, setNewProjectId] = useState(cases[0]?.id || '');
  const [newPn, setNewPn] = useState('PN-806');
  const [newPos, setNewPos] = useState('14');
  const [newCatalogNm, setNewCatalogNm] = useState(catalog[0]?.nmCode || MATERIAL_CATALOG[0].nmCode);
  const [newQty, setNewQty] = useState('2');
  const [newVolume, setNewVolume] = useState('12.5');
  const [newDimensions, setNewDimensions] = useState('12,7 × 800 × 1200 mm');
  const [newOc, setNewOc] = useState('');

  const allItems = cases.flatMap((c) => c.bomItems);
  const filtered = allItems.filter((item) => {
    if (poFilter !== 'todos' && item.projectId !== poFilter) return false;
    if (originFilter !== 'todos' && item.origin !== originFilter) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      const hay = `${item.poCode} ${item.pn} ${item.nmCode} ${item.description} ${item.material} ${item.ocNumber}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalWeight = filtered.reduce((acc, i) => acc + calcBomItemTotalWeightKg(i), 0);
  const importedCount = filtered.filter((i) => i.origin === 'Importado').length;
  const pendingOcCount = filtered.filter((i) => !i.ocNumber || i.ocStatus === 'Revisar OC').length;

  const handleExportBomCsv = () => {
    const headers = [
      'P.O.',
      'PN',
      'Desenho',
      'Posição',
      'Código NM',
      'Descritivo',
      'Material',
      'Classe',
      'Norma',
      'Dimensão',
      'Qtd',
      'Densidade (kg/dm³)',
      'Peso Unit. (kg)',
      'Peso Total (kg)',
      'Ensaios Exigidos',
      'Pintura / Solda',
      'Origem',
      'Lead Time (dias)',
      'Nº OC',
      'Status OC',
    ];
    const rows = filtered.map((item) => [
      item.poCode,
      item.pn,
      item.drawingRef,
      item.position,
      item.nmCode,
      item.description,
      item.material,
      item.materialClass,
      item.normRef,
      item.dimensions,
      item.quantity,
      item.densityKgDm3,
      calcBomItemUnitWeightKg(item),
      calcBomItemTotalWeightKg(item),
      item.testsRequired,
      item.coatingOrWeld,
      item.origin,
      item.leadTimeDays,
      item.ocNumber || '—',
      item.ocStatus,
    ]);
    triggerCsvDownload('planilha_mestre_materiais_NM.csv', buildCsvContent(headers, rows));
  };

  const handleCreateItem = (e: FormEvent) => {
    e.preventDefault();
    const proj = cases.find((c) => c.id === newProjectId) || cases[0];
    const cat = catalog.find((m) => m.nmCode === newCatalogNm) || catalog[0];
    if (!proj) return;

    const qty = Math.max(1, Number(newQty) || 1);
    const vol = Math.max(0.01, Number(newVolume.replace(',', '.')) || 1);

    const newItem: BomItem = {
      id: `bom-${Date.now()}`,
      projectId: proj.id,
      poCode: proj.poCode,
      pn: newPn.trim() || 'PN-001',
      drawingRef: `${newPn.trim() || 'PN'} Rev. atual`,
      position: newPos.trim() || '01',
      nmCode: cat.nmCode,
      description: cat.description,
      material: cat.material,
      materialClass: cat.materialClass,
      normRef: cat.normRef,
      dimensions: newDimensions.trim() || 'Conforme desenho',
      unitVolumeDm3: vol,
      densityKgDm3: cat.densityKgDm3,
      quantity: qty,
      testsRequired: cat.requiredTests,
      coatingOrWeld: 'Conforme VGS do projeto',
      origin: cat.origin,
      leadTimeDays: cat.avgLeadTimeDays,
      ocNumber: newOc.trim(),
      ocStatus: newOc.trim() ? 'Comprado' : 'Pendente',
    };

    onAddBomItem(proj.id, newItem);
    setShowAddForm(false);
    setNewOc('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#0F172A]">
            Planilha mestre de materiais (BOM / NM)
          </h1>
          <p className="mt-1.5 text-sm text-[#64748B]">
            Entrega obrigatória nº 1: consolidação única por P.O. → PN → NM com cálculo automático de peso pela densidade, ensaios exigidos, origem e vínculo com OC.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportBomCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD2DC] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Adicionar NM
          </button>
        </div>
      </div>

      {/* Add NM Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreateItem}
          className="bg-white border border-[#CBD2DC] rounded-lg p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Novo item na planilha de materiais (cálculo automático via tabela de densidades)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="lg:col-span-2">
              <label htmlFor="bom-po" className="block text-xs font-medium text-[#64748B] mb-1">
                P.O. / Projeto
              </label>
              <select
                id="bom-po"
                value={newProjectId}
                onChange={(e) => setNewProjectId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md"
              >
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.poCode} — {c.tdpCode}
                  </option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-2">
              <label htmlFor="bom-cat" className="block text-xs font-medium text-[#64748B] mb-1">
                Material de referência (NM)
              </label>
              <select
                id="bom-cat"
                value={newCatalogNm}
                onChange={(e) => setNewCatalogNm(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md"
              >
                {catalog.map((m) => (
                  <option key={m.nmCode} value={m.nmCode}>
                    {m.nmCode} · {m.material} ({m.origin})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bom-pn" className="block text-xs font-medium text-[#64748B] mb-1">
                PN
              </label>
              <input
                id="bom-pn"
                type="text"
                value={newPn}
                onChange={(e) => setNewPn(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>
            <div>
              <label htmlFor="bom-pos" className="block text-xs font-medium text-[#64748B] mb-1">
                Posição
              </label>
              <input
                id="bom-pos"
                type="text"
                value={newPos}
                onChange={(e) => setNewPos(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>
            <div className="lg:col-span-2">
              <label htmlFor="bom-dim" className="block text-xs font-medium text-[#64748B] mb-1">
                Dimensões
              </label>
              <input
                id="bom-dim"
                type="text"
                value={newDimensions}
                onChange={(e) => setNewDimensions(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>
            <div>
              <label htmlFor="bom-vol" className="block text-xs font-medium text-[#64748B] mb-1">
                Volume unit. (dm³)
              </label>
              <input
                id="bom-vol"
                type="text"
                value={newVolume}
                onChange={(e) => setNewVolume(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>
            <div>
              <label htmlFor="bom-qty" className="block text-xs font-medium text-[#64748B] mb-1">
                Quantidade
              </label>
              <input
                id="bom-qty"
                type="number"
                min="1"
                value={newQty}
                onChange={(e) => setNewQty(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>
            <div>
              <label htmlFor="bom-oc" className="block text-xs font-medium text-[#64748B] mb-1">
                Nº OC (opcional)
              </label>
              <input
                id="bom-oc"
                type="text"
                value={newOc}
                onChange={(e) => setNewOc(e.target.value)}
                placeholder="OC-8860"
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#CBD2DC] rounded-md"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="w-full px-3 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md cursor-pointer"
              >
                Salvar item
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Sub-tabs */}
      <div className="border-b border-[#E2E6EC] flex items-center gap-6">
        <button
          type="button"
          onClick={() => setActiveTab('bom')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
            activeTab === 'bom'
              ? 'border-[#1D4ED8] text-[#1D4ED8]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          Lista de materiais ({allItems.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('catalogo')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
            activeTab === 'catalogo'
              ? 'border-[#1D4ED8] text-[#1D4ED8]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          Tabela de referência NM & densidades ({catalog.length})
        </button>
      </div>

      {activeTab === 'bom' ? (
        <div className="space-y-4">
          {/* Summary Bar */}
          <div className="grid grid-cols-3 bg-white border border-[#E2E6EC] rounded-lg divide-x divide-[#E2E6EC]">
            <div className="p-4">
              <p className="text-xs text-[#64748B]">Peso total filtrado</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#0F172A] tabular-nums">
                {formatNumberBR(totalWeight, 1)} kg
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-[#64748B]">Itens importados</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#B45309] tabular-nums">
                {importedCount}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-[#64748B]">OCs pendentes / revisar</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#B91C1C] tabular-nums">
                {pendingOcCount}
              </p>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Filtrar por P.O."
                value={poFilter}
                onChange={(e) => setPoFilter(e.target.value)}
                className="px-3 py-2 text-xs font-medium bg-white border border-[#CBD2DC] rounded-md text-[#0F172A]"
              >
                <option value="todos">Todas as P.O.s</option>
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.poCode}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por origem"
                value={originFilter}
                onChange={(e) => setOriginFilter(e.target.value as 'todos' | MaterialOrigin)}
                className="px-3 py-2 text-xs font-medium bg-white border border-[#CBD2DC] rounded-md text-[#0F172A]"
              >
                <option value="todos">Nacional e Importado</option>
                <option value="Nacional">Somente Nacional</option>
                <option value="Importado">Somente Importado</option>
              </select>
            </div>

            <div className="relative w-full lg:w-72">
              <Search
                className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar NM, PN, material ou OC"
                aria-label="Buscar materiais"
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#CBD2DC] rounded-md text-[#0F172A]"
              />
            </div>
          </div>

          <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse min-w-[1040px]">
                <thead>
                  <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                    <th className="py-3 px-4">PN / Pos.</th>
                    <th className="py-3 px-4">NM / Descritivo</th>
                    <th className="py-3 px-4">Material & Classe</th>
                    <th className="py-3 px-4">Dimensão</th>
                    <th className="py-3 px-3 text-right">Qtd</th>
                    <th className="py-3 px-3 text-right">Peso calc. (kg)</th>
                    <th className="py-3 px-4">Ensaios exigidos</th>
                    <th className="py-3 px-4">Origem</th>
                    <th className="py-3 px-4">OC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6EC]">
                  {filtered.map((item) => (
                    <tr key={item.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <p className="font-mono font-semibold text-[#0F172A]">
                          {item.pn} · #{item.position}
                        </p>
                        <p className="font-mono text-[11px] text-[#64748B]">{item.poCode}</p>
                      </td>
                      <td className="py-3.5 px-4 max-w-[230px]">
                        <p className="font-mono font-medium text-[#1D4ED8]">{item.nmCode}</p>
                        <p className="text-[#334155] mt-0.5">{item.description}</p>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-[#0F172A]">{item.material}</p>
                        <p className="text-[#64748B] mt-0.5">{item.materialClass} · {item.normRef}</p>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[#334155] whitespace-nowrap">
                        {item.dimensions}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                        {item.quantity}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <p className="font-semibold text-[#0F172A]">
                          {formatNumberBR(calcBomItemTotalWeightKg(item), 1)}
                        </p>
                        <p className="text-[11px] text-[#64748B]">
                          d={item.densityKgDm3.toFixed(2)}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-[#334155] max-w-[200px]">
                        {item.testsRequired}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            item.origin === 'Importado' ? 'text-[#B45309]' : 'text-[#15803D]'
                          }`}
                        >
                          {item.origin}
                        </span>
                        <span className="text-[#64748B] font-mono"> · {item.leadTimeDays}d</span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <p className="font-mono text-[#0F172A]">{item.ocNumber || '—'}</p>
                        <p
                          className={`text-[11px] font-medium ${
                            item.ocStatus === 'Revisar OC' || item.ocStatus === 'Pendente'
                              ? 'text-[#B91C1C]'
                              : item.ocStatus === 'Comprado'
                                ? 'text-[#15803D]'
                                : 'text-[#64748B]'
                          }`}
                        >
                          {item.ocStatus}
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#F8FAFC] text-left font-medium text-[#64748B]">
                  <th className="py-3 px-5">Código NM</th>
                  <th className="py-3 px-4">Descrição</th>
                  <th className="py-3 px-4">Material & Classe</th>
                  <th className="py-3 px-4 text-right">Densidade (kg/dm³)</th>
                  <th className="py-3 px-4">Ensaios típicos</th>
                  <th className="py-3 px-4">Origem</th>
                  <th className="py-3 px-5 text-right">Lead time médio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC]">
                {catalog.map((m) => (
                  <tr key={m.nmCode} className="hover:bg-[#F8FAFC]">
                    <td className="py-3.5 px-5 font-mono font-semibold text-[#1D4ED8]">{m.nmCode}</td>
                    <td className="py-3.5 px-4 text-[#0F172A]">{m.description}</td>
                    <td className="py-3.5 px-4 text-[#334155]">
                      {m.material} · {m.materialClass}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#0F172A]">
                      {m.densityKgDm3.toFixed(2)}
                    </td>
                    <td className="py-3.5 px-4 text-[#334155]">{m.requiredTests}</td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`font-medium ${
                          m.origin === 'Importado' ? 'text-[#B45309]' : 'text-[#15803D]'
                        }`}
                      >
                        {m.origin}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono tabular-nums text-[#0F172A]">
                      {m.avgLeadTimeDays} dias
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

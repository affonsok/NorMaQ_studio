import type { Express } from 'express';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import type {
  ParsedImportPayload,
  ParsedImportSheetSummary,
} from '../src/types/audit';
import {
  classifyTableRows,
  extractStructuredFromText,
  parseCsvRows,
  sanitizeImportString,
} from '../src/utils/importParser';
import { requireAuth, requireRoles } from './auth';
import { getConfig } from './config';
import { validateUploadMagicBytes } from './security';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const IMPORT_AI_SCHEMA = {
  type: 'object',
  properties: {
    catalogItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          nmCode: { type: 'string' },
          description: { type: 'string' },
          material: { type: 'string' },
          materialClass: { type: 'string' },
          normRef: { type: 'string' },
          densityKgDm3: { type: 'number' },
          requiredTests: { type: 'string' },
          origin: { type: 'string', enum: ['Nacional', 'Importado'] },
          avgLeadTimeDays: { type: 'number' },
        },
        required: ['nmCode', 'description', 'material', 'densityKgDm3', 'origin', 'avgLeadTimeDays'],
      },
    },
    bomItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          poCode: { type: 'string' },
          pn: { type: 'string' },
          drawingRef: { type: 'string' },
          position: { type: 'string' },
          nmCode: { type: 'string' },
          description: { type: 'string' },
          material: { type: 'string' },
          materialClass: { type: 'string' },
          normRef: { type: 'string' },
          dimensions: { type: 'string' },
          unitVolumeDm3: { type: 'number' },
          densityKgDm3: { type: 'number' },
          quantity: { type: 'number' },
          testsRequired: { type: 'string' },
          coatingOrWeld: { type: 'string' },
          origin: { type: 'string', enum: ['Nacional', 'Importado'] },
          leadTimeDays: { type: 'number' },
          ocNumber: { type: 'string' },
          ocStatus: { type: 'string', enum: ['Comprado', 'Cotação', 'Pendente', 'Revisar OC'] },
        },
        required: ['pn', 'nmCode', 'description', 'quantity', 'unitVolumeDm3', 'densityKgDm3', 'origin'],
      },
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          poCode: { type: 'string' },
          recordCode: { type: 'string' },
          recordKind: { type: 'string', enum: ['TQ', 'RNC', 'Adicional', 'Alerta'] },
          type: { type: 'string', enum: ['divergente', 'novo', 'faltante', 'conforme'] },
          category: {
            type: 'string',
            enum: ['material', 'norma', 'dimensao', 'quantidade', 'peso', 'cor_pintura', 'ensaio', 'documento'],
          },
          severity: { type: 'string', enum: ['critica', 'alta', 'media', 'baixa'] },
          pnRef: { type: 'string' },
          clauseRef: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          beforeText: { type: 'string' },
          afterText: { type: 'string' },
          specRule: { type: 'string' },
          scopeImpact: { type: 'boolean' },
          costImpactEstimate: { type: 'string' },
          leadTimeImpact: { type: 'string' },
          owner: {
            type: 'string',
            enum: [
              'Gestor de Projeto',
              'Qualidade',
              'Soldagem',
              'Pintura',
              'Fabricação',
              'Custos / Contratos',
              'Doc Control',
              'Cliente',
            ],
          },
          ownerName: { type: 'string' },
          dueDate: { type: 'string' },
          auditNote: { type: 'string' },
        },
        required: ['recordCode', 'recordKind', 'severity', 'title', 'owner', 'dueDate'],
      },
    },
    tdpRows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          poCode: { type: 'string' },
          pn: { type: 'string' },
          equipmentName: { type: 'string' },
          previousRev: { type: 'string' },
          currentRev: { type: 'string' },
          receivedAt: { type: 'string' },
          deadlineAt: { type: 'string' },
          weightPrevKg: { type: 'number' },
          weightCurrKg: { type: 'number' },
          status: {
            type: 'string',
            enum: ['Liberado', 'Em análise', 'Aguardando TQ', 'Adicional de escopo', 'Obsoleto'],
          },
          changesSummary: { type: 'string' },
          postedInSystem: { type: 'boolean' },
          scopeAdditional: { type: 'boolean' },
        },
        required: ['pn', 'equipmentName', 'previousRev', 'currentRev', 'status'],
      },
    },
  },
  required: ['catalogItems', 'bomItems', 'findings', 'tdpRows'],
};

function formatExcelCell(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('').trim();
    }
    if ('result' in value && value.result !== undefined) {
      return formatExcelCell(value.result as ExcelJS.CellValue);
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    return '';
  }
  return String(value).trim();
}

function sheetToRows(sheet: ExcelJS.Worksheet): string[][] {
  const rows: string[][] = [];
  let maxCols = 0;
  sheet.eachRow({ includeEmpty: false }, (row) => {
    if (row.cellCount > maxCols) maxCols = row.cellCount;
  });
  if (maxCols === 0) return rows;

  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let c = 1; c <= maxCols; c += 1) {
      cells.push(formatExcelCell(row.getCell(c).value));
    }
    if (cells.some((v) => v.length > 0)) rows.push(cells);
  });
  return rows;
}

function buildTextPreview(sheets: Array<{ name: string; rows: string[][] }>): string {
  return sheets
    .map((s) => {
      const head = s.rows.slice(0, 60).map((r) => r.join(' | ')).join('\n');
      return `=== ${s.name} ===\n${head}`;
    })
    .join('\n\n')
    .slice(0, 28000);
}

async function buildTemplateWorkbookBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Confronto — Gestão de Materiais Tequali';
  wb.created = new Date();

  const styleHeader = (sheet: ExcelJS.Worksheet) => {
    const row = sheet.getRow(1);
    row.font = { bold: true, color: { argb: 'FF0F172A' }, size: 11 };
    row.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF1F5F9' },
    };
    row.alignment = { vertical: 'middle', horizontal: 'left' };
    row.height = 24;
    sheet.columns.forEach((col) => {
      col.width = Math.max(16, (col.header?.toString().length || 12) + 5);
    });
  };

  // Aba 1: Catálogo NM
  const cat = wb.addWorksheet('Catalogo_NM');
  cat.columns = [
    { header: 'Código NM', key: 'nmCode' },
    { header: 'Descrição', key: 'description' },
    { header: 'Material', key: 'material' },
    { header: 'Classe Material', key: 'materialClass' },
    { header: 'Norma Ref', key: 'normRef' },
    { header: 'Densidade (kg/dm³)', key: 'densityKgDm3' },
    { header: 'Origem Padrão', key: 'origin' },
    { header: 'Lead Time Médio (dias)', key: 'avgLeadTimeDays' },
    { header: 'Ensaios Exigidos', key: 'requiredTests' },
  ];
  cat.addRows([
    {
      nmCode: 'NM-20410',
      description: 'Chapa Estrutural Offshore 19 mm',
      material: 'ASTM A572 Gr.50 Normalizado',
      materialClass: 'Aço Carbono Estrutural',
      normRef: 'DNV-OS-C101',
      densityKgDm3: 7.85,
      origin: 'Importado',
      avgLeadTimeDays: 90,
      requiredTests: 'Charpy -20°C + Cert. 3.2',
    },
    {
      nmCode: 'NM-20425',
      description: 'Flange Cego Classe 1500',
      material: 'ASTM A182 F51 Duplex',
      materialClass: 'Aço Inox Duplex',
      normRef: 'API 6A / NACE MR0175',
      densityKgDm3: 7.8,
      origin: 'Importado',
      avgLeadTimeDays: 105,
      requiredTests: 'PMI 100% + Dureza HRC + UT',
    },
  ]);
  styleHeader(cat);

  // Aba 2: Materiais / BOM
  const bom = wb.addWorksheet('Materiais_BOM');
  bom.columns = [
    { header: 'P.O.', key: 'poCode' },
    { header: 'PN', key: 'pn' },
    { header: 'Desenho', key: 'drawingRef' },
    { header: 'Posição', key: 'position' },
    { header: 'Código NM', key: 'nmCode' },
    { header: 'Descrição', key: 'description' },
    { header: 'Material', key: 'material' },
    { header: 'Dimensões', key: 'dimensions' },
    { header: 'Qtd', key: 'quantity' },
    { header: 'Volume (dm³)', key: 'unitVolumeDm3' },
    { header: 'Densidade (kg/dm³)', key: 'densityKgDm3' },
    { header: 'Origem', key: 'origin' },
    { header: 'Lead Time (dias)', key: 'leadTimeDays' },
    { header: 'OC', key: 'ocNumber' },
    { header: 'Status OC', key: 'ocStatus' },
  ];
  bom.addRows([
    {
      poCode: 'PO-4500192840',
      pn: 'PN-910',
      drawingRef: 'DWG-910-R02',
      position: '08',
      nmCode: 'NM-20410',
      description: 'Chapa reforço base manifold',
      material: 'ASTM A572 Gr.50',
      dimensions: '1200 x 800 x 19 mm',
      quantity: 4,
      unitVolumeDm3: 18.24,
      densityKgDm3: 7.85,
      origin: 'Importado',
      leadTimeDays: 90,
      ocNumber: 'OC-88210',
      ocStatus: 'Cotação',
    },
  ]);
  styleHeader(bom);

  // Aba 3: TQ / RNC / Adicionais
  const tq = wb.addWorksheet('TQ_RNC_Adicionais');
  tq.columns = [
    { header: 'P.O.', key: 'poCode' },
    { header: 'Código', key: 'recordCode' },
    { header: 'Tipo', key: 'recordKind' },
    { header: 'Severidade', key: 'severity' },
    { header: 'Categoria', key: 'category' },
    { header: 'PN', key: 'pnRef' },
    { header: 'Título', key: 'title' },
    { header: 'Antes', key: 'beforeText' },
    { header: 'Depois', key: 'afterText' },
    { header: 'Setor', key: 'owner' },
    { header: 'Prazo', key: 'dueDate' },
    { header: 'Impacto Custo', key: 'costImpactEstimate' },
    { header: 'Impacto Prazo', key: 'leadTimeImpact' },
  ];
  tq.addRows([
    {
      poCode: 'PO-4500192840',
      recordCode: 'TQ-IMP-01',
      recordKind: 'TQ',
      severity: 'alta',
      category: 'ensaio',
      pnRef: 'PN-910',
      title: 'Confirmar frequência de Charpy -20°C',
      beforeText: 'Certificado 3.1 padrão',
      afterText: 'Charpy -20°C por corrida',
      owner: 'Qualidade',
      dueDate: '2026-12-28',
      costImpactEstimate: '+R$ 14.500',
      leadTimeImpact: '+12 dias',
    },
  ]);
  styleHeader(tq);

  // Aba 4: Controle TDP
  const tdp = wb.addWorksheet('Controle_TDP');
  tdp.columns = [
    { header: 'P.O.', key: 'poCode' },
    { header: 'PN', key: 'pn' },
    { header: 'Equipamento', key: 'equipmentName' },
    { header: 'Rev Anterior', key: 'previousRev' },
    { header: 'Rev Atual', key: 'currentRev' },
    { header: 'Recebido Em', key: 'receivedAt' },
    { header: 'Prazo Limite', key: 'deadlineAt' },
    { header: 'Peso Ant (kg)', key: 'weightPrevKg' },
    { header: 'Peso Atual (kg)', key: 'weightCurrKg' },
    { header: 'Status', key: 'status' },
    { header: 'Resumo Mudanças', key: 'changesSummary' },
    { header: 'Postado e-Click', key: 'postedInSystem' },
    { header: 'Adicional Escopo', key: 'scopeAdditional' },
  ];
  tdp.addRows([
    {
      poCode: 'PO-4500192840',
      pn: 'PN-915',
      equipmentName: 'Suporte Auxiliar ROV',
      previousRev: 'Rev. 01',
      currentRev: 'Rev. 02',
      receivedAt: '2026-12-18',
      deadlineAt: '2026-12-21',
      weightPrevKg: 420,
      weightCurrKg: 468,
      status: 'Em análise',
      changesSummary: 'Aumento de massa +11,4% após reforço estrutural.',
      postedInSystem: 'Não',
      scopeAdditional: 'Sim',
    },
  ]);
  styleHeader(tdp);

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

function buildTemplateCsv(): string {
  return [
    '\uFEFFCódigo NM;Descrição;Material;Classe Material;Norma Ref;Densidade (kg/dm³);Origem Padrão;Lead Time Médio (dias);Ensaios Exigidos',
    'NM-20410;Chapa Estrutural Offshore 19 mm;ASTM A572 Gr.50 Normalizado;Aço Carbono Estrutural;DNV-OS-C101;7,85;Importado;90;Charpy -20°C + Cert. 3.2',
    'NM-20425;Flange Cego Classe 1500;ASTM A182 F51 Duplex;Aço Inox Duplex;API 6A / NACE MR0175;7,80;Importado;105;PMI 100% + Dureza HRC + UT',
  ].join('\r\n');
}

export function registerImportRoutes(app: Express) {
  app.get('/api/import/template', requireAuth, async (req, res) => {
    try {
      const format = String(req.query.format || 'xlsx').toLowerCase();
      if (format === 'csv') {
        const csv = buildTemplateCsv();
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="modelo_catalogo_nm_tequali.csv"');
        res.send(csv);
        return;
      }

      const buffer = await buildTemplateWorkbookBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="modelo_importacao_tequali.xlsx"'
      );
      res.send(buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao gerar modelo.';
      res.status(500).json({ error: msg });
    }
  });

  app.post(
    '/api/import/parse',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'COMERCIAL_VENDAS', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO', 'SUPRIMENTOS', 'CDOC']),
    async (req, res) => {
    try {
      const { fileName, contentBase64 } = (req.body || {}) as {
        fileName?: string;
        contentBase64?: string;
      };

      const safeFileName = path.basename(sanitizeImportString(fileName, 180));
      if (!safeFileName || typeof contentBase64 !== 'string' || !contentBase64) {
        res.status(400).json({ error: 'Envie um arquivo Excel (.xlsx), CSV (.csv) ou Word (.docx) válido.' });
        return;
      }

      const ext = path.extname(safeFileName).toLowerCase();
      if (ext === '.xls') {
        res.status(400).json({
          error: 'Formato .xls legado não é suportado diretamente. Salve a planilha como .xlsx ou .csv no Excel e envie novamente.',
        });
        return;
      }
      if (!['.xlsx', '.csv', '.docx'].includes(ext)) {
        res.status(400).json({
          error: 'Formato não suportado. Use arquivos .xlsx (Excel), .csv ou .docx (Word).',
        });
        return;
      }

      const buffer = Buffer.from(contentBase64, 'base64');
      if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
        res.status(400).json({
          error: 'Tamanho de arquivo inválido. Limite máximo: 10 MB.',
        });
        return;
      }

      const magicCheck = validateUploadMagicBytes(buffer, safeFileName);
      if (!magicCheck.ok) {
        res.status(400).json({ error: magicCheck.error || 'Arquivo inválido.' });
        return;
      }

      const payload: ParsedImportPayload = {
        fileName: safeFileName,
        fileKind: ext === '.docx' ? 'docx' : ext === '.csv' ? 'csv' : 'xlsx',
        mode: 'estruturado',
        rawTextPreview: '',
        sheets: [],
        warnings: [],
        catalogItems: [],
        bomItems: [],
        findings: [],
        tdpRows: [],
      };

      if (ext === '.xlsx') {
        // Verifica assinatura ZIP básica (arquivos .xlsx são pacotes ZIP iniciados por "PK")
        if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
          res.status(400).json({
            error: 'O arquivo .xlsx enviado parece corrompido ou não é uma pasta de trabalho Excel válida.',
          });
          return;
        }

        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);

        const rawSheetsForPreview: Array<{ name: string; rows: string[][] }> = [];
        for (const ws of wb.worksheets) {
          const rows = sheetToRows(ws);
          if (rows.length === 0) continue;
          rawSheetsForPreview.push({ name: ws.name, rows });
          const parsed = classifyTableRows(rows, ws.name);
          const summary: ParsedImportSheetSummary = {
            name: ws.name,
            rowCount: Math.max(0, rows.length - 1),
            detectedKind: parsed.detectedKind,
          };
          payload.sheets.push(summary);
          payload.warnings.push(...parsed.warnings);
          payload.catalogItems.push(...parsed.catalogItems);
          payload.bomItems.push(...parsed.bomItems);
          payload.findings.push(...parsed.findings);
          payload.tdpRows.push(...parsed.tdpRows);
        }
        payload.rawTextPreview = buildTextPreview(rawSheetsForPreview);
      } else if (ext === '.csv') {
        const text = buffer.toString('utf-8');
        const rows = parseCsvRows(text);
        const baseName = path.basename(safeFileName, ext);
        const parsed = classifyTableRows(rows, baseName);
        payload.sheets.push({
          name: baseName,
          rowCount: Math.max(0, rows.length - 1),
          detectedKind: parsed.detectedKind,
        });
        payload.warnings.push(...parsed.warnings);
        payload.catalogItems.push(...parsed.catalogItems);
        payload.bomItems.push(...parsed.bomItems);
        payload.findings.push(...parsed.findings);
        payload.tdpRows.push(...parsed.tdpRows);
        payload.rawTextPreview = text.slice(0, 28000);
      } else if (ext === '.docx') {
        if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
          res.status(400).json({
            error: 'O arquivo .docx enviado parece corrompido ou não é um documento Word válido.',
          });
          return;
        }
        const extracted = await mammoth.extractRawText({ buffer });
        const rawText = (extracted.value || '').trim();
        if (!rawText) {
          res.status(400).json({
            error: 'Não foi possível extrair texto deste documento Word.',
          });
          return;
        }
        const structured = extractStructuredFromText(rawText);
        payload.sheets = structured.sheets;
        payload.warnings = structured.warnings;
        payload.catalogItems = structured.catalogItems;
        payload.bomItems = structured.bomItems;
        payload.findings = structured.findings;
        payload.tdpRows = structured.tdpRows;
        payload.rawTextPreview = rawText.slice(0, 28000);
      }

      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao interpretar arquivo.';
      res.status(500).json({ error: `Falha ao ler arquivo: ${msg}` });
    }
  });

  app.post(
    '/api/import/classify-ai',
    requireAuth,
    requireRoles(['SUPER_ADMIN', 'DIRETORIA_APROVADOR', 'ORCAMENTACAO_PROPOSTAS', 'ENGENHARIA_PROJETO', 'QUALIDADE_INSPECAO']),
    async (req, res) => {
    try {
      const { fileName, rawText } = (req.body || {}) as {
        fileName?: string;
        rawText?: string;
      };
      const cleanText = sanitizeImportString(rawText, 28000);
      if (!cleanText) {
        res.status(400).json({ error: 'Não há conteúdo textual para classificar com IA.' });
        return;
      }

      const apiKey = getConfig().geminiApiKey;
      if (!apiKey) {
        res.status(503).json({
          error:
            'Chave de análise automática (GEMINI_API_KEY) não configurada no servidor.',
        });
        return;
      }

      const ai = new GoogleGenAI({ apiKey });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'Você é um especialista em importação e classificação de cadastros industriais (Petróleo & Gás / Caldeiraria / Offshore — Tequali). Extraia todos os registros presentes no texto em 4 listas: catalogItems (Catálogo NM com densidades e lead times), bomItems (Lista de materiais / BOM de projetos), findings (TQ, RNC, Adicionais ou Alertas), e tdpRows (Controle de revisões TDP). Não invente dados ausentes; use valores neutros apenas para campos obrigatórios quando o documento não especificar.',
        input: [
          `Arquivo: ${sanitizeImportString(fileName, 160) || 'Documento'}`,
          '',
          'Extraia e classifique fielmente os itens abaixo em JSON:',
          cleanText,
        ].join('\n'),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: IMPORT_AI_SCHEMA,
        },
      });

      const jsonText = interaction.output_text?.trim();
      if (!jsonText) {
        res.status(502).json({ error: 'A classificação por IA não retornou JSON válido.' });
        return;
      }

      const parsed = JSON.parse(jsonText) as {
        catalogItems?: ParsedImportPayload['catalogItems'];
        bomItems?: ParsedImportPayload['bomItems'];
        findings?: ParsedImportPayload['findings'];
        tdpRows?: ParsedImportPayload['tdpRows'];
      };

      res.json({
        catalogItems: Array.isArray(parsed.catalogItems) ? parsed.catalogItems : [],
        bomItems: Array.isArray(parsed.bomItems) ? parsed.bomItems : [],
        findings: Array.isArray(parsed.findings) ? parsed.findings : [],
        tdpRows: Array.isArray(parsed.tdpRows) ? parsed.tdpRows : [],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro na classificação com IA.';
      res.status(500).json({ error: `Falha ao classificar com IA: ${msg}` });
    }
  });
}

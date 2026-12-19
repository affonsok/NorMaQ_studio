import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import path from 'path';
import { extractText } from 'unpdf';
import { segmentTextIntoClauses, type ClauseDraft } from '../src/utils/normativeEngine';

export interface IdpExtractionResult {
  rawText: string;
  pageCount: number;
  clauses: ClauseDraft[];
}

export async function extractDocumentToClauses(
  buffer: Buffer,
  fileName: string,
  docCode: string
): Promise<IdpExtractionResult> {
  const ext = path.extname(fileName).toLowerCase();
  let rawText = '';
  let pageCount = 1;

  if (ext === '.pdf') {
    const uint8 = new Uint8Array(buffer);
    const pdf = await extractText(uint8, { mergePages: false });
    const pages = Array.isArray(pdf.text) ? pdf.text : [String(pdf.text || '')];
    pageCount = Math.max(1, pages.length);
    rawText = pages
      .map((pageTxt, idx) => `[pág. ${idx + 1}]\n${String(pageTxt || '').trim()}`)
      .join('\n\n');
  } else if (ext === '.docx') {
    const res = await mammoth.extractRawText({ buffer });
    rawText = (res.value || '').trim();
    pageCount = Math.max(1, Math.ceil(rawText.length / 2600));
  } else if (ext === '.xlsx') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    const chunks: string[] = [];
    wb.worksheets.forEach((ws) => {
      chunks.push(`# ${ws.name}`);
      ws.eachRow({ includeEmpty: false }, (row) => {
        const vals: string[] = [];
        row.eachCell({ includeEmpty: false }, (cell) => {
          const txt = String(cell.value ?? '').trim();
          if (txt) vals.push(txt);
        });
        if (vals.length > 0) chunks.push(vals.join(' — '));
      });
    });
    rawText = chunks.join('\n\n');
    pageCount = Math.max(1, wb.worksheets.length);
  } else {
    rawText = buffer.toString('utf-8').replace(/^\uFEFF/, '').trim();
    pageCount = Math.max(1, Math.ceil(rawText.length / 2800));
  }

  const clauses = segmentTextIntoClauses(rawText, docCode);
  return { rawText, pageCount, clauses };
}

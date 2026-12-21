import ExcelJS from 'exceljs';

function flattenCell(value: unknown): unknown {
  if (value == null) return '';
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') return value;
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    const rec = value as { result?: unknown; text?: string; richText?: Array<{ text?: string }>; formula?: string };
    if (rec.richText) return rec.richText.map((p) => p.text || '').join('');
    if (typeof rec.text === 'string') return rec.text;
    if ('hyperlink' in rec && rec.text == null && typeof (rec as { hyperlink?: unknown }).hyperlink === 'string') {
      return String((rec as { hyperlink: string }).hyperlink);
    }
    if (rec.result != null) return flattenCell(rec.result);
  }
  return String(value);
}

export async function readWorkbookSheets(
  buffer: ArrayBuffer,
): Promise<Array<{ name: string; matrix: unknown[][] }>> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb.worksheets.map((ws) => {
    const colCount = Math.max(ws.columnCount || 0, 1);
    const rowCount = Math.max(ws.rowCount || 0, 0);
    const matrix: unknown[][] = [];
    for (let r = 1; r <= rowCount; r += 1) {
      const row = ws.getRow(r);
      const line: unknown[] = [];
      for (let c = 1; c <= colCount; c += 1) {
        line.push(flattenCell(row.getCell(c).value));
      }
      matrix.push(line);
    }
    return { name: ws.name, matrix };
  });
}

export async function downloadAoaXlsx(
  filename: string,
  sheets: Array<{ name: string; rows: Array<Array<string | number>> }>,
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name.slice(0, 31) || 'Sheet');
    for (const row of sheet.rows) ws.addRow(row);
  }
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Ячейка оформленной выгрузки: текст, число или процент { percent } (формат с одним знаком после запятой). */
export type StyledXlsxCell = string | number | { percent: number };

/**
 * Книга с оформлением отчётов: шапка жирная, выделение строк highlight (индекс строки с 0, 0 = шапка), первая строка закреплена, автофильтр по шапке,
 * ширина колонок по содержимому, проценты с одним знаком после запятой, без формул.
 */
export async function styledXlsxBuffer(
  sheets: Array<{ name: string; rows: StyledXlsxCell[][]; highlight?: number[] }>,
): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name.slice(0, 31) || 'Sheet', { views: [{ state: 'frozen', ySplit: 1 }] });
    const widths: number[] = [];
    for (const row of sheet.rows) {
      const added = ws.addRow(row.map((c) => (typeof c === 'object' && c ? c.percent : c)));
      row.forEach((c, i) => {
        const cell = added.getCell(i + 1);
        if (typeof c === 'object' && c) cell.numFmt = '0.0';
        const text = typeof c === 'object' && c ? c.percent.toFixed(1) : String(c ?? '');
        widths[i] = Math.max(widths[i] || 0, ...text.split('\n').map((l) => l.length));
      });
    }
    ws.getRow(1).font = { bold: true };
    // Выделенные строки (например, пункты ниже 50 %): светло-красная заливка.
    for (const index of sheet.highlight || []) {
      ws.getRow(index + 1).eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8D7DA' } };
      });
    }
    widths.forEach((w, i) => {
      ws.getColumn(i + 1).width = Math.min(60, Math.max(8, w + 2));
    });
    const columns = Math.max(1, sheet.rows[0]?.length || 1);
    if (sheet.rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns } };
  }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

/** Скачать готовый файл (xlsx, zip) из буфера. */
export function downloadBuffer(filename: string, buffer: ArrayBuffer | Uint8Array | Blob, type: string): void {
  const blob = buffer instanceof Blob ? buffer : new Blob([buffer as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

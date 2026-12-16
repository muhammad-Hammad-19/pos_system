import type ExcelJS from 'exceljs';
import Papa from 'papaparse';
import Decimal from 'decimal.js';
import { blobToBase64, getElectronDesktop } from '@/lib/desktopBridge';
import {
  BULK_IMPORT_HEADERS,
  BULK_SAMPLE_ROWS,
  isValidEntryQty,
  normalizeUnitAlias,
  sanitizeSpreadsheetText,
  type BulkImportRowInput,
  type MeasurementCategory,
  type Product,
} from '@shared/index';

export interface ParsedImportOutcome {
  rows: BulkImportRowInput[];
  errors: string[];
}

function triggerDownload(filename: string, blob: Blob): void {
  const desktop = getElectronDesktop();
  if (desktop) {
    const kind = filename.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx';
    void blobToBase64(blob).then((base64Data) =>
      desktop.saveExportFile({ defaultFileName: filename, kind, base64Data }),
    );
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildSampleRow(category: MeasurementCategory, categoryUnits: string[]): string[] {
  const sample = [...BULK_SAMPLE_ROWS[category]];
  if (!categoryUnits.includes(sample[3] ?? '') && categoryUnits[0]) {
    sample[3] = categoryUnits[0];
    sample[4] = category === 'Count' || category === 'Packaging' ? '5' : '5.125';
    sample[5] = '1';
  }
  return sample;
}

export async function downloadXlsxImportTemplate(
  category: MeasurementCategory,
  categoryUnits: string[],
): Promise<void> {
  const { default: ExcelJSModule } = await import('exceljs');
  const workbook = new ExcelJSModule.Workbook();
  const sheet = workbook.addWorksheet('Products');

  const headers = [...BULK_IMPORT_HEADERS];
  const sample = buildSampleRow(category, categoryUnits);

  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF263B52' },
  };
  headerRow.height = 24;

  const sampleCells = sample.map((val, idx) =>
    idx >= 4 ? Number(val) : sanitizeSpreadsheetText(val),
  );
  sheet.addRow(sampleCells);

  sheet.columns = headers.map((h, idx) => ({
    header: h,
    width: idx <= 2 ? 24 : 18,
  }));

  // Add Excel Data Validation dropdown on Stock unit column (D2:D1001)
  if (categoryUnits.length > 0) {
    const formula = `"${categoryUnits.join(',')}"`;
    for (let rowIdx = 2; rowIdx <= 1001; rowIdx++) {
      sheet.getCell(`D${rowIdx}`).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [formula],
        showErrorMessage: true,
        errorStyle: 'warning',
        errorTitle: 'Check stock unit',
        error: 'Choose a compatible enabled unit from this category.',
      };
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerDownload(`${category}_Inventory_Template.xlsx`, blob);
}

export function downloadCsvImportTemplate(
  category: MeasurementCategory,
  categoryUnits: string[],
): void {
  const sample = buildSampleRow(category, categoryUnits).map((v) => sanitizeSpreadsheetText(v));
  const csv = Papa.unparse({
    fields: [...BULK_IMPORT_HEADERS],
    data: [sample],
  });
  const blob = new Blob([`\ufeff${csv}\r\n`], {
    type: 'text/csv;charset=utf-8',
  });
  triggerDownload(`${category}_Inventory_Template.csv`, blob);
}

interface RawParsedRow {
  rowNumber: number;
  cells: string[];
  hasFormula: boolean;
}

function cellToString(value: ExcelJS.CellValue): { text: string; hasFormula: boolean } {
  if (value === null || value === undefined) return { text: '', hasFormula: false };
  if (typeof value === 'object') {
    if ('formula' in value || 'sharedFormula' in value) {
      return { text: '', hasFormula: true };
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return {
        text: value.richText.map((part) => part.text).join(''),
        hasFormula: false,
      };
    }
    if ('text' in value && typeof value.text === 'string') {
      return { text: value.text, hasFormula: false };
    }
    if ('result' in value) {
      return { text: String(value.result ?? ''), hasFormula: true };
    }
  }
  const str = String(value);
  return {
    text: str,
    hasFormula: /^\s*[=+@]/.test(str) && !/^[-+]?\d+(\.\d+)?$/.test(str.trim()),
  };
}

async function parseXlsxFile(file: File): Promise<RawParsedRow[]> {
  const buffer = await file.arrayBuffer();
  const { default: ExcelJSModule } = await import('exceljs');
  const workbook = new ExcelJSModule.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error('No worksheet found in Excel file.');
  }

  const rows: RawParsedRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells: string[] = [];
    let hasFormula = false;
    for (let col = 1; col <= BULK_IMPORT_HEADERS.length; col++) {
      const parsed = cellToString(row.getCell(col).value);
      if (parsed.hasFormula) hasFormula = true;
      cells.push(parsed.text.trim());
    }
    rows.push({ rowNumber, cells, hasFormula });
  });
  return rows;
}

async function parseCsvFile(file: File): Promise<RawParsedRow[]> {
  const text = await file.text();
  const cleanText = text.replace(/^\ufeff/, '');
  const parsed = Papa.parse<string[]>(cleanText, {
    skipEmptyLines: true,
  });
  if (parsed.errors.length > 0) {
    throw new Error(parsed.errors[0]?.message || 'Invalid CSV format.');
  }
  return parsed.data.map((cells, idx) => ({
    rowNumber: idx + 1,
    cells: cells.map((c) => String(c ?? '').trim()),
    hasFormula: cells.some(
      (c) => /^\s*[=+@]/.test(String(c ?? '')) && !/^[-+]?\d+(\.\d+)?$/.test(String(c ?? '').trim()),
    ),
  }));
}

function isValidPriceText(val: string): boolean {
  if (!val) return false;
  try {
    const d = new Decimal(val);
    return d.isFinite() && d.gte(0) && d.decimalPlaces() <= 2;
  } catch {
    return false;
  }
}

function isValidNonNegativeNumber(val: string): boolean {
  if (!val) return false;
  try {
    const d = new Decimal(val);
    return d.isFinite() && d.gte(0);
  } catch {
    return false;
  }
}

export async function parseAndValidateBulkImportFile(
  file: File,
  category: MeasurementCategory,
  categoryUnits: string[],
  existingProducts: Product[],
): Promise<ParsedImportOutcome> {
  if (file.size > 5 * 1024 * 1024) {
    return { rows: [], errors: ['Maximum workbook size is 5 MB.'] };
  }

  const isCsv = /\.csv$/i.test(file.name);
  const isXlsx = /\.xlsx$/i.test(file.name);
  if (!isCsv && !isXlsx) {
    return { rows: [], errors: ['Please upload a .xlsx or .csv file.'] };
  }

  let rawRows: RawParsedRow[];
  try {
    rawRows = isCsv ? await parseCsvFile(file) : await parseXlsxFile(file);
  } catch (err) {
    return {
      rows: [],
      errors: [err instanceof Error ? err.message : 'Failed to parse file.'],
    };
  }

  const headerIdx = rawRows.findIndex((r) =>
    BULK_IMPORT_HEADERS.every((h, i) => (r.cells[i] ?? '').trim() === h),
  );
  if (headerIdx < 0) {
    return {
      rows: [],
      errors: ['Template headers do not match. Download the correct template.'],
    };
  }

  const seenKeys = new Set(
    existingProducts.map((p) => `${p.name.trim().toLowerCase()}|${p.unit}`),
  );
  const validRows: BulkImportRowInput[] = [];
  const errors: string[] = [];

  for (const row of rawRows.slice(headerIdx + 1)) {
    if (!row.cells.some((c) => c.trim().length > 0)) continue;

    const [
      name = '',
      nameUr = '',
      prodCategory = '',
      rawUnit = '',
      openingQty = '',
      minStock = '',
      cost = '',
      wholesale = '',
      retail = '',
    ] = row.cells;

    const unit = normalizeUnitAlias(rawUnit, categoryUnits);
    const dupKey = `${name.trim().toLowerCase()}|${unit}`;

    let err = '';
    if (row.hasFormula) {
      err = 'Use values, not formulas';
    } else if (!name.trim() || !prodCategory.trim()) {
      err = 'Product name and category required';
    } else if (!categoryUnits.includes(unit)) {
      err = `Unit "${rawUnit || '—'}" is disabled or incompatible with ${category}`;
    } else if (
      ![openingQty, minStock, cost, wholesale, retail].every(isValidNonNegativeNumber)
    ) {
      err = 'Numeric values are required and must be non-negative';
    } else if (!isValidEntryQty(openingQty, unit, true) || !isValidEntryQty(minStock, unit, true)) {
      err = 'Invalid measurement precision for selected unit';
    } else if (
      !isValidPriceText(cost) ||
      !isValidPriceText(wholesale) ||
      !isValidPriceText(retail)
    ) {
      err = 'Prices allow up to two decimal places';
    } else if (seenKeys.has(dupKey)) {
      err = 'Duplicate product name and stock unit';
    }

    if (err) {
      errors.push(`Row ${row.rowNumber}: ${err}`);
    } else {
      seenKeys.add(dupKey);
      validRows.push({
        rowNumber: row.rowNumber,
        name: name.trim(),
        nameUr: nameUr.trim(),
        category: prodCategory.trim(),
        unit,
        openingQty,
        minStock,
        cost,
        wholesale,
        retail,
      });
    }
  }

  if (validRows.length === 0 && errors.length === 0) {
    errors.push('No products found to import.');
  }
  if (validRows.length > 1000) {
    errors.push('Maximum 1,000 rows per import.');
  }

  return { rows: validRows, errors };
}

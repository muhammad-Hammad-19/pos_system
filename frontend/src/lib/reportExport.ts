import Papa from 'papaparse';
import { formatPaisa, sanitizeSpreadsheetText } from '@shared/index';
import { bytesToBase64, getElectronDesktop } from '@/lib/desktopBridge';

export interface ExportColumnDef {
  label: string;
  align?: 'left' | 'right' | 'center';
  /** 'currency' writes genuine number with #,##0.00; 'qty' writes 0.###; 'text' writes sanitized string */
  kind?: 'text' | 'currency' | 'qty';
}

export interface ExportCellValue {
  text: string;
  /** Numeric PKR amount or numeric stock measure used for genuine Excel numeric cells */
  numeric?: number | null;
}

export interface ExportSection {
  title?: string;
  columns: ExportColumnDef[];
  rows: ExportCellValue[][];
  totals?: ExportCellValue[];
}

export interface ReportExportPayload {
  title: string;
  businessName: string;
  periodLabel: string;
  filterSummary: string;
  isRtl?: boolean;
  filenameBase: string;
  sections: ExportSection[];
}

function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function safeFileSlug(raw: string): string {
  return (
    raw
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'Report'
  );
}

export async function exportReportXlsx(payload: ReportExportPayload): Promise<void> {
  const { default: ExcelJSModule } = await import('exceljs');
  const workbook = new ExcelJSModule.Workbook();
  workbook.creator = payload.businessName;
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(payload.title.slice(0, 28) || 'Report', {
    views: [{ rightToLeft: Boolean(payload.isRtl) }],
  });

  // Metadata rows
  const titleRow = sheet.addRow([sanitizeSpreadsheetText(payload.businessName)]);
  titleRow.font = { bold: true, size: 13, color: { argb: 'FF892426' } };

  const subRow = sheet.addRow([sanitizeSpreadsheetText(payload.title)]);
  subRow.font = { bold: true, size: 11, color: { argb: 'FFB33132' } };

  sheet.addRow([sanitizeSpreadsheetText(`Period: ${payload.periodLabel}`)]);
  sheet.addRow([sanitizeSpreadsheetText(`Filters: ${payload.filterSummary || 'All records'}`)]);
  sheet.addRow([]);

  const maxColWidths: number[] = [];
  const trackWidth = (colIdx: number, val: string) => {
    const len = Math.min(44, Math.max(12, val.length + 3));
    maxColWidths[colIdx] = Math.max(maxColWidths[colIdx] ?? 12, len);
  };

  for (const section of payload.sections) {
    if (section.title) {
      const secTitleRow = sheet.addRow([sanitizeSpreadsheetText(section.title)]);
      secTitleRow.font = { bold: true, size: 10.5, color: { argb: 'FF892426' } };
    }

    const headerRow = sheet.addRow(section.columns.map((c) => sanitizeSpreadsheetText(c.label)));
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF892426' },
    };
    headerRow.height = 22;
    section.columns.forEach((c, idx) => trackWidth(idx, c.label));

    for (const rowCells of section.rows) {
      const values = rowCells.map((cell, idx) => {
        const col = section.columns[idx];
        trackWidth(idx, cell.text);
        if ((col?.kind === 'currency' || col?.kind === 'qty') && typeof cell.numeric === 'number' && Number.isFinite(cell.numeric)) {
          return cell.numeric;
        }
        return sanitizeSpreadsheetText(cell.text);
      });
      const r = sheet.addRow(values);
      section.columns.forEach((col, idx) => {
        const xlCell = r.getCell(idx + 1);
        if (col.kind === 'currency' && typeof xlCell.value === 'number') {
          xlCell.numFmt = '#,##0.00';
          xlCell.alignment = { horizontal: 'right' };
        } else if (col.kind === 'qty' && typeof xlCell.value === 'number') {
          xlCell.numFmt = '0.###';
          xlCell.alignment = { horizontal: 'right' };
        } else if (col.align === 'right') {
          xlCell.alignment = { horizontal: 'right' };
        }
      });
    }

    if (section.totals && section.totals.length > 0) {
      const totValues = section.totals.map((cell, idx) => {
        const col = section.columns[idx];
        trackWidth(idx, cell.text);
        if ((col?.kind === 'currency' || col?.kind === 'qty') && typeof cell.numeric === 'number' && Number.isFinite(cell.numeric)) {
          return cell.numeric;
        }
        return sanitizeSpreadsheetText(cell.text);
      });
      const totRow = sheet.addRow(totValues);
      totRow.font = { bold: true, color: { argb: 'FF262626' } };
      totRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF9E9E6' },
      };
      section.columns.forEach((col, idx) => {
        const xlCell = totRow.getCell(idx + 1);
        if (col.kind === 'currency' && typeof xlCell.value === 'number') {
          xlCell.numFmt = '#,##0.00';
          xlCell.alignment = { horizontal: 'right' };
        } else if (col.kind === 'qty' && typeof xlCell.value === 'number') {
          xlCell.numFmt = '0.###';
          xlCell.alignment = { horizontal: 'right' };
        } else if (col.align === 'right') {
          xlCell.alignment = { horizontal: 'right' };
        }
      });
    }

    sheet.addRow([]);
  }

  maxColWidths.forEach((width, idx) => {
    sheet.getColumn(idx + 1).width = width;
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const filename = `${safeFileSlug(payload.filenameBase)}.xlsx`;
  const desktop = getElectronDesktop();
  if (desktop) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer as ArrayBuffer);
    await desktop.saveExportFile({
      defaultFileName: filename,
      kind: 'xlsx',
      base64Data: bytesToBase64(bytes),
    });
    return;
  }
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerDownload(filename, blob);
}

export function exportReportCsv(payload: ReportExportPayload): void {
  const lines: string[][] = [
    [sanitizeSpreadsheetText(payload.businessName)],
    [sanitizeSpreadsheetText(payload.title)],
    [sanitizeSpreadsheetText(`Period: ${payload.periodLabel}`)],
    [sanitizeSpreadsheetText(`Filters: ${payload.filterSummary || 'All records'}`)],
    [],
  ];

  for (const section of payload.sections) {
    if (section.title) {
      lines.push([sanitizeSpreadsheetText(section.title)]);
    }
    lines.push(section.columns.map((c) => sanitizeSpreadsheetText(c.label)));
    for (const row of section.rows) {
      lines.push(row.map((cell) => sanitizeSpreadsheetText(cell.text)));
    }
    if (section.totals && section.totals.length > 0) {
      lines.push(section.totals.map((cell) => sanitizeSpreadsheetText(cell.text)));
    }
    lines.push([]);
  }

  const csv = Papa.unparse(lines);
  const filename = `${safeFileSlug(payload.filenameBase)}.csv`;
  const desktop = getElectronDesktop();
  if (desktop) {
    const encoded = new TextEncoder().encode(`\ufeff${csv}\r\n`);
    void desktop.saveExportFile({
      defaultFileName: filename,
      kind: 'csv',
      base64Data: bytesToBase64(encoded),
    });
    return;
  }
  const blob = new Blob([`\ufeff${csv}\r\n`], {
    type: 'text/csv;charset=utf-8',
  });
  triggerDownload(filename, blob);
}

export function printReportHtml(params: {
  title: string;
  businessName: string;
  periodLabel: string;
  filterSummary: string;
  contentHtml: string;
  isRtl?: boolean;
  paperSize?: 'A4' | 'A5' | '80mm';
  thermalHeightMm?: number;
  rawDocument?: boolean;
}): void {
  let root = document.getElementById('erp-print-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'erp-print-root';
    document.body.appendChild(root);
  }

  let pageStyle = document.getElementById('erp-dynamic-print-page') as HTMLStyleElement | null;
  if (!pageStyle) {
    pageStyle = document.createElement('style');
    pageStyle.id = 'erp-dynamic-print-page';
    document.head.appendChild(pageStyle);
  }

  const paper = params.paperSize ?? 'A4';
  const bodyHtml =
    paper === '80mm' || params.rawDocument
      ? params.contentHtml
      : `<div class="erp-print-doc">
          <div class="erp-print-head">
            <div>
              <h2>${escapeHtml(params.businessName)}</h2>
              <div class="erp-print-title">${escapeHtml(params.title)}</div>
            </div>
            <div class="erp-print-meta">
              <div>${escapeHtml(params.periodLabel)}</div>
              <div>${escapeHtml(params.filterSummary || 'All records')}</div>
            </div>
          </div>
          ${params.contentHtml}
        </div>`;

  const desktop = getElectronDesktop();
  if (desktop) {
    const wrappedDirHtml = `<div dir="${params.isRtl ? 'rtl' : 'ltr'}" class="${paper === '80mm' ? 'erp-print-thermal' : 'erp-print-sheet'}">${bodyHtml}</div>`;
    void desktop.printHtml({
      html: wrappedDirHtml,
      paperSize: paper,
      thermalHeightMm: params.thermalHeightMm,
      title: params.title,
    });
    return;
  }

  if (paper === '80mm') {
    const h = Math.max(80, params.thermalHeightMm ?? 210);
    pageStyle.textContent = `@page { size: 80mm ${h}mm; margin: 0; }`;
  } else {
    pageStyle.textContent = `@page { size: ${paper}; margin: 8mm; }`;
  }

  root.setAttribute('dir', params.isRtl ? 'rtl' : 'ltr');
  root.className = paper === '80mm' ? 'erp-print-thermal' : 'erp-print-sheet';
  root.innerHTML = bodyHtml;

  window.print();
}

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildSimpleHtmlTable(section: ExportSection): string {
  const titleHtml = section.title ? `<h3 class="erp-print-sec-title">${escapeHtml(section.title)}</h3>` : '';
  const headHtml = `<thead><tr>${section.columns
    .map((c) => `<th class="${c.align === 'right' ? 'num' : ''}">${escapeHtml(c.label)}</th>`)
    .join('')}</tr></thead>`;
  const bodyHtml = `<tbody>${section.rows
    .map(
      (r) =>
        `<tr>${r
          .map((cell, idx) => `<td class="${section.columns[idx]?.align === 'right' ? 'num' : ''}">${escapeHtml(cell.text)}</td>`)
          .join('')}</tr>`,
    )
    .join('')}</tbody>`;
  const footHtml = section.totals
    ? `<tfoot><tr>${section.totals
        .map((cell, idx) => `<td class="${section.columns[idx]?.align === 'right' ? 'num' : ''}"><strong>${escapeHtml(cell.text)}</strong></td>`)
        .join('')}</tr></tfoot>`
    : '';
  return `<section class="erp-print-section">${titleHtml}<table class="erp-print-table">${headHtml}${bodyHtml}${footHtml}</table></section>`;
}

export function formatAccountSignedPaisa(signedPaisa: number): string {
  if (signedPaisa > 0) return `${formatPaisa(signedPaisa)} Dr`;
  if (signedPaisa < 0) return `${formatPaisa(-signedPaisa)} Cr`;
  return formatPaisa(0);
}

export function getPositionParts(
  signedPaisa: number,
  labels: { receivable: string; payable: string; balanced: string },
): { amountText: string; statusLabel: string } {
  if (signedPaisa > 0) return { amountText: formatPaisa(signedPaisa), statusLabel: labels.receivable };
  if (signedPaisa < 0) return { amountText: formatPaisa(-signedPaisa), statusLabel: labels.payable };
  return { amountText: formatPaisa(0), statusLabel: labels.balanced };
}

export function formatPositionPaisa(
  signedPaisa: number,
  labels: { receivable: string; payable: string; balanced: string },
): string {
  const { amountText, statusLabel } = getPositionParts(signedPaisa, labels);
  return `${amountText} · ${statusLabel}`;
}


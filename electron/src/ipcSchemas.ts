import { z } from 'zod';

export function isTrustedSenderUrl(senderUrl: string | undefined | null, allowedOrigin: string): boolean {
  if (!senderUrl) return false;
  return senderUrl === allowedOrigin || senderUrl.startsWith(`${allowedOrigin}/`);
}

export const saveExportSchema = z.object({
  defaultFileName: z.string().trim().min(1).max(160),
  kind: z.enum(['xlsx', 'csv', 'pdf']),
  base64Data: z.string().min(1).max(70_000_000),
});

export const saveBackupCopySchema = z.object({
  defaultFileName: z.string().trim().min(1).max(160),
  base64Data: z.string().min(1).max(700_000_000),
});

export const printHtmlSchema = z.object({
  html: z.string().min(1).max(10_000_000),
  paperSize: z.enum(['A4', 'A5', '80mm']).default('A4'),
  thermalHeightMm: z.number().min(60).max(2000).optional(),
  landscape: z.boolean().optional(),
  copies: z.number().int().min(1).max(20).optional(),
  deviceName: z.string().trim().max(200).optional(),
  silent: z.boolean().optional(),
  title: z.string().trim().max(200).optional(),
});

export const exportPdfSchema = z.object({
  html: z.string().min(1).max(10_000_000),
  paperSize: z.enum(['A4', 'A5', '80mm']).default('A4'),
  thermalHeightMm: z.number().min(60).max(2000).optional(),
  landscape: z.boolean().optional(),
  defaultFileName: z.string().trim().min(1).max(160),
  title: z.string().trim().max(200).optional(),
});

export function sanitizeFileName(raw: string, requiredExt: string): string {
  const base = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120) || 'export';
  const ext = requiredExt.startsWith('.') ? requiredExt : `.${requiredExt}`;
  return base.toLowerCase().endsWith(ext.toLowerCase()) ? base : `${base}${ext}`;
}

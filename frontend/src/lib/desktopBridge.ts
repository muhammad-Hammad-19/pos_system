export interface DesktopApiConfig {
  apiBaseUrl: string;
  desktopToken: string;
}

export interface DesktopInfo {
  appVersion: string;
  dataDir: string;
  databasePath: string;
  backupDirectory: string;
  logDirectory: string;
  platform: string;
}

export interface SaveFileResult {
  canceled: boolean;
  filePath?: string;
}

export interface OpenRestoreFileResult {
  canceled: boolean;
  fileName?: string;
  base64Data?: string;
}

export interface OpenImageFileResult {
  canceled: boolean;
  fileName?: string;
  dataUrl?: string;
}

export interface OpenImportFileResult {
  canceled: boolean;
  fileName?: string;
  base64Data?: string;
}

export interface DesktopPrinterInfo {
  name: string;
  displayName: string;
  isDefault: boolean;
  status: number;
}

export interface PrintHtmlInput {
  html: string;
  paperSize: 'A4' | 'A5' | '80mm';
  thermalHeightMm?: number;
  landscape?: boolean;
  copies?: number;
  deviceName?: string;
  silent?: boolean;
  title?: string;
}

export interface ExportPdfInput {
  html: string;
  paperSize: 'A4' | 'A5' | '80mm';
  thermalHeightMm?: number;
  landscape?: boolean;
  defaultFileName: string;
  title?: string;
}

export interface ElectronDesktopBridge {
  isDesktop: true;
  getApiConfig(): DesktopApiConfig;
  getDesktopInfo(): Promise<DesktopInfo>;
  saveExportFile(input: {
    defaultFileName: string;
    kind: 'xlsx' | 'csv' | 'pdf';
    base64Data: string;
  }): Promise<SaveFileResult>;
  saveBackupCopy(input: {
    defaultFileName: string;
    base64Data: string;
  }): Promise<SaveFileResult>;
  getBackupDestination(): Promise<{
    configuredPath: string | null;
    available: boolean;
    writable: boolean;
    reason?: string;
  }>;
  browseBackupDestination(): Promise<{
    canceled: boolean;
    configuredPath: string | null;
    available: boolean;
    writable: boolean;
    reason?: string;
  }>;
  openRestoreFile(): Promise<OpenRestoreFileResult>;
  openImageFile(): Promise<OpenImageFileResult>;
  openImportFile(): Promise<OpenImportFileResult>;
  listPrinters(): Promise<DesktopPrinterInfo[]>;
  printHtml(input: PrintHtmlInput): Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  exportHtmlToPdf(input: ExportPdfInput): Promise<SaveFileResult>;
}

declare global {
  interface Window {
    electronDesktop?: ElectronDesktopBridge;
  }
}

export function getElectronDesktop(): ElectronDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.electronDesktop;
  return bridge && bridge.isDesktop === true ? bridge : null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

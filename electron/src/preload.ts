import { contextBridge, ipcRenderer } from 'electron';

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

const desktopBridge = {
  isDesktop: true as const,
  getApiConfig: (): DesktopApiConfig => ipcRenderer.sendSync('desktop:get-api-config') as DesktopApiConfig,
  getDesktopInfo: (): Promise<DesktopInfo> => ipcRenderer.invoke('desktop:get-info'),
  saveExportFile: (input: {
    defaultFileName: string;
    kind: 'xlsx' | 'csv' | 'pdf';
    base64Data: string;
  }): Promise<SaveFileResult> => ipcRenderer.invoke('desktop:save-export-file', input),
  saveBackupCopy: (input: {
    defaultFileName: string;
    base64Data: string;
  }): Promise<SaveFileResult> => ipcRenderer.invoke('desktop:save-backup-copy', input),
  getBackupDestination: (): Promise<{
    configuredPath: string | null;
    available: boolean;
    writable: boolean;
    reason?: string;
  }> => ipcRenderer.invoke('desktop:get-backup-destination'),
  browseBackupDestination: (): Promise<{
    canceled: boolean;
    configuredPath: string | null;
    available: boolean;
    writable: boolean;
    reason?: string;
  }> => ipcRenderer.invoke('desktop:browse-backup-destination'),
  openRestoreFile: (): Promise<OpenRestoreFileResult> => ipcRenderer.invoke('desktop:open-restore-file'),
  openImageFile: (): Promise<OpenImageFileResult> => ipcRenderer.invoke('desktop:open-image-file'),
  openImportFile: (): Promise<OpenImportFileResult> => ipcRenderer.invoke('desktop:open-import-file'),
  listPrinters: (): Promise<DesktopPrinterInfo[]> => ipcRenderer.invoke('desktop:list-printers'),
  printHtml: (input: PrintHtmlInput): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:print-html', input),
  exportHtmlToPdf: (input: ExportPdfInput): Promise<SaveFileResult> =>
    ipcRenderer.invoke('desktop:export-html-pdf', input),
};

contextBridge.exposeInMainWorld('electronDesktop', desktopBridge);

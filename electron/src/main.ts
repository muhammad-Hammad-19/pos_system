import { app, BrowserWindow, session } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BackendManager } from './backendManager';
import { prepareAndMigrateDatabase } from './dbLifecycle';
import { registerIpcHandlers } from './ipc';
import { createDesktopLogger, type DesktopLogger } from './logger';
import {
  APP_DISPLAY_NAME,
  APP_ORIGIN,
  ensureDataDirectories,
  loadOrCreateJwtSecret,
  resolveDataPaths,
  resolveWorkspaceRoot,
} from './paths';
import { registerAppProtocolHandler, registerPrivilegedAppScheme } from './protocol';

app.setName(APP_DISPLAY_NAME);
// Stable Windows identity (taskbar grouping, notifications, single-instance ownership).
app.setName('iSysware Trading ERP - Client02');
app.setAppUserModelId('com.isysware.tradingerp.client02');
registerPrivilegedAppScheme();

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
const backendManager = new BackendManager();
let isQuitting = false;
let desktopLogger: DesktopLogger | null = null;

function buildLoadingHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
<title>${APP_DISPLAY_NAME}</title>
<style>
  body { margin: 0; font-family: 'Segoe UI', Arial, sans-serif; background: #F7F5F4; color: #262626; display: flex; align-items: center; justify-content: center; height: 100vh; }
  .card { background: #FFFFFF; border: 1px solid #E5DAD8; border-top: 4px solid #892426; border-radius: 8px; padding: 32px 40px; text-align: center; max-width: 440px; box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
  h1 { margin: 0 0 8px; font-size: 20px; color: #892426; }
  p { margin: 0; font-size: 13px; color: #665B59; }
  .bar { margin: 20px auto 0; width: 180px; height: 4px; background: #F9E9E6; border-radius: 2px; overflow: hidden; }
  .bar > div { width: 45%; height: 100%; background: #B33132; animation: slide 1.1s infinite ease-in-out; }
  @keyframes slide { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }
</style>
</head>
<body>
  <div class="card">
    <h1>${APP_DISPLAY_NAME}</h1>
    <p>Preparing offline SQLite database and local ERP service...</p>
    <div class="bar"><div></div></div>
  </div>
</body>
</html>`;
}

function buildErrorHtml(title: string, detail: string, logPath: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
<title>${APP_DISPLAY_NAME} — Startup Error</title>
<style>
  body { margin: 0; font-family: 'Segoe UI', Arial, sans-serif; background: #F7F5F4; color: #262626; display: flex; align-items: center; justify-content: center; height: 100vh; }
  .card { background: #FFFFFF; border: 1px solid #E5DAD8; border-top: 4px solid #b91c1c; border-radius: 8px; padding: 28px 34px; max-width: 540px; box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
  h1 { margin: 0 0 10px; font-size: 18px; color: #b91c1c; }
  p { margin: 0 0 12px; font-size: 13px; color: #262626; line-height: 1.5; }
  .meta { font-size: 12px; color: #665B59; background: #FAF7F6; border: 1px solid #E5DAD8; padding: 10px; border-radius: 6px; word-break: break-all; }
</style>
</head>
<body>
  <div class="card">
    <h1>${esc(title)}</h1>
    <p>${esc(detail)}</p>
    <div class="meta">Diagnostics log: ${esc(logPath)}</div>
  </div>
</body>
</html>`;
}

function createMainWindow(appRoot: string): BrowserWindow {
  // Installed layout ships only the compiled frontend; the source tree has the public folder.
  const iconPath =
    [path.join(appRoot, 'frontend', 'dist', 'favicon.png'), path.join(appRoot, 'frontend', 'public', 'favicon.png')].find(
      (candidate) => fs.existsSync(candidate),
    ) ?? path.join(appRoot, 'frontend', 'dist', 'favicon.png');
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 680,
    title: APP_DISPLAY_NAME,
    icon: iconPath,
    backgroundColor: '#F7F5F4',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !app.isPackaged && process.env.ERP_ALLOW_DEVTOOLS === '1',
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(`${APP_ORIGIN}/`) && targetUrl !== APP_ORIGIN) {
      event.preventDefault();
      desktopLogger?.warn('Blocked navigation to untrusted URL', { targetUrl });
    }
  });

  win.webContents.on('will-redirect', (event, targetUrl) => {
    if (!targetUrl.startsWith(`${APP_ORIGIN}/`) && targetUrl !== APP_ORIGIN) {
      event.preventDefault();
      desktopLogger?.warn('Blocked redirect to untrusted URL', { targetUrl });
    }
  });

  // The application never embeds other web content.
  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
    desktopLogger?.warn('Blocked webview attachment');
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    desktopLogger?.error('Renderer process ended unexpectedly', { reason: details.reason, exitCode: details.exitCode });
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  return win;
}

function applySecurityPolicies(apiPort: number): void {
  const defaultSession = session.defaultSession;

  defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  defaultSession.setPermissionCheckHandler(() => false);

  const csp = [
    `default-src 'self' ${APP_ORIGIN}`,
    `script-src 'self' ${APP_ORIGIN}`,
    `style-src 'self' 'unsafe-inline' ${APP_ORIGIN}`,
    `img-src 'self' data: blob: ${APP_ORIGIN}`,
    `font-src 'self' data: ${APP_ORIGIN}`,
    `connect-src 'self' http://127.0.0.1:${apiPort}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');

  defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.url.startsWith(`${APP_ORIGIN}/`) || details.url === APP_ORIGIN) {
      const headers = { ...details.responseHeaders };
      headers['Content-Security-Policy'] = [csp];
      callback({ responseHeaders: headers });
      return;
    }
    callback({ responseHeaders: details.responseHeaders });
  });
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const appRoot = resolveWorkspaceRoot(__dirname);
    const frontendDistDir = path.join(appRoot, 'frontend', 'dist');
    const backendRoot = path.join(appRoot, 'backend');
    const baseDataDir = process.env.ERP_DATA_DIR?.trim() || app.getPath('userData');
    const dataPaths = resolveDataPaths(baseDataDir);

    ensureDataDirectories(dataPaths, app.getVersion());
    const logger = createDesktopLogger(dataPaths.logsDir);
    desktopLogger = logger;

    logger.info('Electron desktop application starting', {
      appVersion: app.getVersion(),
      dataDir: dataPaths.dataDir,
      platform: process.platform,
      packaged: app.isPackaged,
      electron: process.versions.electron,
    });

    registerAppProtocolHandler(frontendDistDir);

    mainWindow = createMainWindow(appRoot);
    await mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildLoadingHtml())}`);

    const desktopToken = crypto.randomBytes(32).toString('hex');
    const jwtSecret = loadOrCreateJwtSecret(dataPaths.runtimeKeyPath);

    try {
      await prepareAndMigrateDatabase({
        nodeExecPath: process.execPath,
        backendRoot,
        databasePath: dataPaths.databasePath,
        backupDir: dataPaths.backupDir,
        logger,
      });

      const started = await backendManager.start({
        nodeExecPath: process.execPath,
        backendRoot,
        databasePath: dataPaths.databasePath,
        backupDir: dataPaths.backupDir,
        appConfigPath: dataPaths.appConfigPath,
        jwtSecret,
        desktopToken,
        allowedOrigin: APP_ORIGIN,
        logger,
        onUnexpectedExit: (code, signal) => {
          if (isQuitting || !mainWindow || mainWindow.isDestroyed()) return;
          void mainWindow.loadURL(
            `data:text/html;charset=utf-8,${encodeURIComponent(
              buildErrorHtml(
                'Local ERP Service Stopped Unexpectedly',
                `The local database service exited unexpectedly (code=${code ?? 'unknown'}, signal=${signal ?? 'none'}). Please close and reopen the application.`,
                logger.logFilePath,
              ),
            )}`,
          );
        },
      });

      applySecurityPolicies(started.port);

      registerIpcHandlers({
        appVersion: app.getVersion(),
        // Installed: the whole installation folder is protected from being chosen as a save target.
        appRoot: app.isPackaged ? path.dirname(process.execPath) : appRoot,
        dataPaths,
        logger,
        getApiBaseUrl: () => backendManager.apiBaseUrl,
        desktopToken,
        getMainWindow: () => mainWindow,
      });

      await mainWindow.loadURL(`${APP_ORIGIN}/index.html`);
      logger.info('Renderer loaded successfully', { origin: APP_ORIGIN });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown startup error';
      logger.error('Desktop startup failed', { error: message });
      if (mainWindow && !mainWindow.isDestroyed()) {
        await mainWindow.loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(
            buildErrorHtml('Unable to Start iSysware Trading ERP', message, logger.logFilePath),
          )}`,
        );
      }
    }
  });

  app.on('before-quit', async (event) => {
    if (isQuitting) return;
    isQuitting = true;
    event.preventDefault();
    desktopLogger?.info('Application shutting down');
    await backendManager.stop();
    app.quit();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

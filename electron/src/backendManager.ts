import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { DesktopLogger } from './logger';

export function findFreeLoopbackPort(host = '127.0.0.1'): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, host, () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Failed to allocate loopback port'));
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function checkHealthOnce(port: number, desktopToken: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/api/health',
        method: 'GET',
        headers: {
          'X-Desktop-Token': desktopToken,
        },
        timeout: 1500,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

export interface BackendStartOptions {
  nodeExecPath: string;
  backendRoot: string;
  databasePath: string;
  backupDir: string;
  appConfigPath?: string;
  jwtSecret: string;
  desktopToken: string;
  allowedOrigin: string;
  logger: DesktopLogger;
  port?: number;
  onUnexpectedExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
}

export class BackendManager {
  private child: ChildProcess | null = null;
  private stopping = false;
  private port = 0;

  get apiBaseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get allocatedPort(): number {
    return this.port;
  }

  async start(options: BackendStartOptions): Promise<{ port: number; apiBaseUrl: string }> {
    const entryPath = path.join(options.backendRoot, 'dist', 'backend', 'src', 'server.js');
    if (!fs.existsSync(entryPath)) {
      throw new Error(`Compiled backend entry not found: ${entryPath}`);
    }

    this.stopping = false;
    this.port = options.port ?? (await findFreeLoopbackPort('127.0.0.1'));

    const dbUrl = `file:${path.resolve(options.databasePath)}?connection_limit=1&socket_timeout=30`;

    options.logger.info('Starting local ERP backend', {
      port: this.port,
      databasePath: options.databasePath,
    });

    const child = spawn(options.nodeExecPath, [entryPath], {
      cwd: options.backendRoot,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        ERP_WATCH_STDIN: '1',
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(this.port),
        DATABASE_URL: dbUrl,
        ERP_BACKUP_DIR: options.backupDir,
        ...(options.appConfigPath ? { ERP_APP_CONFIG_PATH: options.appConfigPath } : {}),
        JWT_SECRET: options.jwtSecret,
        ERP_DESKTOP_TOKEN: options.desktopToken,
        ERP_ALLOWED_ORIGIN: options.allowedOrigin,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;

    let earlyExitCode: number | null = null;
    let earlyExitSignal: NodeJS.Signals | null = null;
    let exitedEarly = false;

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text) {
        options.logger.info('backend:stdout', { line: text.slice(0, 500) });
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text) {
        options.logger.error('backend:stderr', { line: text.slice(0, 500) });
      }
    });

    child.on('exit', (code, signal) => {
      exitedEarly = true;
      earlyExitCode = code;
      earlyExitSignal = signal;
      this.child = null;
      if (!this.stopping) {
        options.logger.error('Local ERP backend exited unexpectedly', { code, signal });
        options.onUnexpectedExit?.(code, signal);
      } else {
        options.logger.info('Local ERP backend stopped cleanly', { code, signal });
      }
    });

    // The first start after installation is slow while Windows security scans the new files.
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (exitedEarly) {
        throw new Error(
          `Backend process exited before becoming ready (code=${earlyExitCode}, signal=${earlyExitSignal})`,
        );
      }
      const healthy = await checkHealthOnce(this.port, options.desktopToken);
      if (healthy) {
        options.logger.info('Local ERP backend is ready', { port: this.port });
        return { port: this.port, apiBaseUrl: this.apiBaseUrl };
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    await this.stop();
    throw new Error('Timed out waiting for local ERP backend health check');
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;

    this.stopping = true;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        this.child = null;
        resolve();
      };

      child.once('exit', done);

      // Closing stdin triggers graceful shutdown in server.ts (ERP_WATCH_STDIN=1).
      try {
        child.stdin?.end();
      } catch {
        // Ignore
      }
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore
      }

      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
        done();
      }, 5000);
    });
  }
}

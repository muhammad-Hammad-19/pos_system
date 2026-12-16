import { protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { APP_HOST, APP_PROTOCOL } from './paths';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

export function registerPrivilegedAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_PROTOCOL,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
  ]);
}

export function resolveStaticAssetPath(frontendDistDir: string, requestUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${APP_PROTOCOL}:` || parsed.hostname !== APP_HOST) {
    return null;
  }

  let relPath = decodeURIComponent(parsed.pathname);
  if (relPath === '/' || relPath === '') {
    relPath = '/index.html';
  }
  const normalizedRoot = path.resolve(frontendDistDir);
  const candidate = path.resolve(normalizedRoot, relPath.replace(/^\/+/, ''));

  if (candidate !== normalizedRoot && !candidate.startsWith(normalizedRoot + path.sep)) {
    return null;
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }

  // For SPA route refreshes without file extension, fall back to index.html.
  if (!path.extname(candidate)) {
    const indexPath = path.join(normalizedRoot, 'index.html');
    if (fs.existsSync(indexPath)) {
      return indexPath;
    }
  }

  return null;
}

export function registerAppProtocolHandler(frontendDistDir: string): void {
  protocol.handle(APP_PROTOCOL, async (request) => {
    const filePath = resolveStaticAssetPath(frontendDistDir, request.url);
    if (!filePath) {
      return new Response('Not Found', { status: 404 });
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const data = await fs.promises.readFile(filePath);
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=31536000, immutable',
      },
    });
  });
}

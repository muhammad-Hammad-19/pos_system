// Prepares release/stage for electron-builder. Run after `npm run electron:build`.
//   release/stage/app      -> packed into app.asar (compiled main process, preload, zod)
//   release/stage/backend  -> resources/backend (compiled backend, Prisma schema + migrations,
//                             production-only node_modules with the Prisma engines)
// The compiled frontend is taken directly from frontend/dist by the builder configuration.
// Nothing from .env files, databases, backups, tests or sources is copied.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const STAGE = path.join(ROOT, 'release', 'stage');
const electronPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'package.json'), 'utf8'));
const version = process.env.ERP_RELEASE_VERSION?.trim() || electronPkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Invalid release version: ${version}`);

function need(file) {
  if (!fs.existsSync(file)) throw new Error(`Missing build output: ${file}. Run "npm run electron:build" first.`);
}
need(path.join(ROOT, 'electron', 'dist', 'main.js'));
need(path.join(ROOT, 'electron', 'dist', 'preload.js'));
need(path.join(ROOT, 'backend', 'dist', 'backend', 'src', 'server.js'));
need(path.join(ROOT, 'frontend', 'dist', 'index.html'));
need(path.join(ROOT, 'backend', 'node_modules', '.prisma', 'client', 'query_engine-windows.dll.node'));

fs.rmSync(STAGE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });

// ── app (asar) ──
const appDir = path.join(STAGE, 'app');
fs.mkdirSync(appDir, { recursive: true });
for (const name of fs.readdirSync(path.join(ROOT, 'electron', 'dist'))) {
  if (!name.endsWith('.js') || name.endsWith('.test.js')) continue;
  fs.copyFileSync(path.join(ROOT, 'electron', 'dist', name), path.join(appDir, name));
}
const zodDir = [path.join(ROOT, 'electron', 'node_modules', 'zod'), path.join(ROOT, 'node_modules', 'zod')].find((d) =>
  fs.existsSync(d),
);
if (!zodDir) throw new Error('zod not found for the desktop shell');
fs.cpSync(zodDir, path.join(appDir, 'node_modules', 'zod'), { recursive: true });
fs.writeFileSync(
  path.join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: 'isysware-trading-erp',
      productName: 'iSysware Trading ERP',
      version,
      description: 'iSysware Trading ERP - offline trading and accounting desktop application',
      author: 'iSysware',
      main: 'main.js',
      // Declared so the packager includes it in app.asar.
      dependencies: { zod: JSON.parse(fs.readFileSync(path.join(zodDir, 'package.json'), 'utf8')).version },
      private: true,
    },
    null,
    2,
  ),
);

// ── backend (resources/backend) ──
const backendSrc = path.join(ROOT, 'backend');
const backendDst = path.join(STAGE, 'backend');
fs.mkdirSync(backendDst, { recursive: true });
fs.copyFileSync(path.join(backendSrc, 'package.json'), path.join(backendDst, 'package.json'));
fs.copyFileSync(path.join(backendSrc, 'package-lock.json'), path.join(backendDst, 'package-lock.json'));
fs.cpSync(path.join(backendSrc, 'dist'), path.join(backendDst, 'dist'), {
  recursive: true,
  filter: (src) => !/\.(map|tsbuildinfo)$/.test(src),
});
fs.mkdirSync(path.join(backendDst, 'prisma'), { recursive: true });
fs.copyFileSync(path.join(backendSrc, 'prisma', 'schema.prisma'), path.join(backendDst, 'prisma', 'schema.prisma'));
fs.cpSync(path.join(backendSrc, 'prisma', 'migrations'), path.join(backendDst, 'prisma', 'migrations'), {
  recursive: true,
});
const clientSeedSrc = path.join(backendSrc, 'prisma', 'client-seed.sqlite');
if (fs.existsSync(clientSeedSrc)) {
  fs.copyFileSync(clientSeedSrc, path.join(backendDst, 'prisma', 'client-seed.sqlite'));
}

// The exact dependency tree that passed the test suites, with development packages removed.
console.log('Copying backend node_modules ...');
fs.cpSync(path.join(backendSrc, 'node_modules'), path.join(backendDst, 'node_modules'), {
  recursive: true,
  verbatimSymlinks: true,
});
console.log('Removing development dependencies ...');
const npmCli = process.env.npm_execpath;
const pruneArgs = ['prune', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'];
if (npmCli && npmCli.endsWith('.js')) {
  execFileSync(process.execPath, [npmCli, ...pruneArgs], { cwd: backendDst, stdio: 'inherit' });
} else {
  execFileSync('npm', pruneArgs, { cwd: backendDst, stdio: 'inherit', shell: true });
}

// Files that are never needed at run time.
const removed = { files: 0 };
const dropFile = /\.(md|markdown|map|ts|tsx|flow|tsbuildinfo)$/i;
const keepTs = /\.d\.ts$/i;
function sweep(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      sweep(full);
    } else if ((dropFile.test(entry.name) && !keepTs.test(entry.name)) || /^\.env/i.test(entry.name)) {
      fs.rmSync(full, { force: true });
      removed.files += 1;
    }
  }
}
sweep(path.join(backendDst, 'node_modules'));
fs.rmSync(path.join(backendDst, 'node_modules', '.cache'), { recursive: true, force: true });
fs.rmSync(path.join(backendDst, 'node_modules', '.package-lock.json'), { force: true });

// The components the installed application cannot start without.
const required = [
  'dist/backend/src/server.js',
  'prisma/schema.prisma',
  'prisma/migrations/migration_lock.toml',
  'node_modules/prisma/build/index.js',
  'node_modules/@prisma/client/package.json',
  'node_modules/.prisma/client/query_engine-windows.dll.node',
  'node_modules/.prisma/client/schema.prisma',
  'node_modules/@prisma/engines/schema-engine-windows.exe',
  'node_modules/express/package.json',
];
for (const rel of required) {
  if (!fs.existsSync(path.join(backendDst, rel))) throw new Error(`Staged backend is missing ${rel}`);
}
// (typescript stays: npm keeps it as an optional peer of Prisma.)
for (const forbidden of ['jest', 'eslint', 'supertest', 'nodemon', 'tsx', 'ts-jest']) {
  if (fs.existsSync(path.join(backendDst, 'node_modules', forbidden))) {
    throw new Error(`Development dependency still present in staged backend: ${forbidden}`);
  }
}
console.log(`Stage ready: version ${version}, ${removed.files} unneeded files removed`);

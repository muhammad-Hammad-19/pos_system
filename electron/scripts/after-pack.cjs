// electron-builder afterPack hook.
// 1. electron-builder leaves node_modules folders out of extraResources, so the backend's production
//    dependencies (Express, Prisma client, Prisma engines and CLI) are copied here explicitly.
// 2. Electron's development placeholder application is removed.
// 3. The build fails if any component the installed application needs is absent.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  const resources = path.join(context.appOutDir, 'resources');
  const stagedModules = path.join(context.packager.projectDir, 'release', 'stage', 'backend', 'node_modules');
  const target = path.join(resources, 'backend', 'node_modules');
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(stagedModules, target, { recursive: true, verbatimSymlinks: true });
  fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });

  const required = [
    'app.asar',
    'frontend/dist/index.html',
    'backend/dist/backend/src/server.js',
    'backend/prisma/schema.prisma',
    'backend/prisma/migrations/migration_lock.toml',
    'backend/node_modules/express/package.json',
    'backend/node_modules/prisma/build/index.js',
    'backend/node_modules/@prisma/client/package.json',
    'backend/node_modules/.prisma/client/query_engine-windows.dll.node',
    'backend/node_modules/@prisma/engines/schema-engine-windows.exe',
  ];
  const missing = required.filter((rel) => !fs.existsSync(path.join(resources, rel)));
  if (missing.length > 0) throw new Error(`Packaged application is missing: ${missing.join(', ')}`);

  const asar = require('@electron/asar');
  const entries = asar.listPackage(path.join(resources, 'app.asar'));
  const normalized = entries.map((e) => e.split(path.sep).join('/').replace(/^\/+/, ''));
  for (const needed of ['main.js', 'preload.js', 'node_modules/zod/package.json']) {
    if (!normalized.includes(needed)) throw new Error(`app.asar is missing ${needed}`);
  }
  console.log('  • afterPack: backend dependencies copied and packaged contents verified');
};

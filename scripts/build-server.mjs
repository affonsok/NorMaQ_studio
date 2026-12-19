import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve(process.cwd(), 'dist');
const distCliDir = path.join(distDir, 'cli');

fs.mkdirSync(distCliDir, {recursive: true});

const commonOptions = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  sourcemap: true,
  logLevel: 'info',
};

await Promise.all([
  esbuild.build({
    ...commonOptions,
    entryPoints: ['server.ts'],
    outfile: 'dist/server.js',
  }),
  esbuild.build({
    ...commonOptions,
    entryPoints: ['server/cli/migrate.ts'],
    outfile: 'dist/cli/migrate.js',
  }),
  esbuild.build({
    ...commonOptions,
    entryPoints: ['server/cli/create-admin.ts'],
    outfile: 'dist/cli/create-admin.js',
  }),
]);

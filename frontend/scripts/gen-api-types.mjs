import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const outFile = resolve(rootDir, 'src/types/api.generated.ts');

const backendUrl = (
  process.env.BACKEND_INTERNAL_URL || 'http://localhost:4000'
).replace(/\/$/, '');
const fallbackSpec = resolve(rootDir, '../backend/openapi.json');
const inputSource =
  process.env.OPENAPI_INPUT ||
  (process.argv.includes('--file') || !process.env.USE_HTTP
    ? existsSync(fallbackSpec)
      ? fallbackSpec
      : `${backendUrl}/api/docs-json`
    : `${backendUrl}/api/docs-json`);

mkdirSync(dirname(outFile), { recursive: true });

const cliBin = resolve(
  rootDir,
  'node_modules/.bin',
  process.platform === 'win32' ? 'openapi-typescript.cmd' : 'openapi-typescript',
);

const quote = (s) => (process.platform === 'win32' ? `"${s}"` : s);

console.log(`Generating API types from ${inputSource} -> ${outFile}`);
execFileSync(quote(cliBin), [quote(inputSource), '-o', quote(outFile)], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

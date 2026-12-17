import { build } from '../../node_modules/esbuild/lib/main.js';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const outDir = mkdtempSync(join(tmpdir(), 'learning-farm-tests-'));
const tests = readdirSync(here).filter((name) => name.endsWith('.test.ts'));
const outputs = [];

try {
  for (const name of tests) {
    const output = join(outDir, name.replace(/\.ts$/, '.mjs'));
    await build({
      entryPoints: [join(here, name)],
      outfile: output,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      sourcemap: 'inline',
      external: ['node:*'],
      logLevel: 'silent',
    });
    outputs.push(output);
  }
  const result = spawnSync(process.execPath, ['--test', ...outputs], {
    cwd: process.cwd(),
    stdio: 'inherit',
  });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

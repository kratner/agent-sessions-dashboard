// Bundles test/*.test.ts with esbuild and runs them with Node's built-in test runner.
//   npm test
import * as esbuild from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const outdir = 'out-test';
rmSync(outdir, { recursive: true, force: true });
const entryPoints = readdirSync('test')
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => join('test', f));
await esbuild.build({ entryPoints, outdir, bundle: true, platform: 'node', format: 'cjs', target: 'node20', outExtension: { '.js': '.cjs' }, logLevel: 'warning',
  // Code under test that imports 'vscode' gets a small stand-in (test/vscodeStub.ts).
  alias: { vscode: './test/vscodeStub.ts' } });

// The MCP server as it ships (ESM, everything bundled), for test/agent.test.ts to start over stdio.
await esbuild.build({ entryPoints: ['src/agent/mcp.ts'], outfile: join(outdir, 'mcp.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node20', logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });

const files = readdirSync(outdir).filter((f) => f.endsWith('.cjs')).map((f) => join(outdir, f));
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(result.status ?? 1);

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { connectLines, installAgentFiles } from '../src/agent/install';

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('installAgentFiles copies the bundles, then only what changed', async () => {
  const dist = tmp('as-dist-'), dest = path.join(tmp('as-store-'), 'agent');
  fs.writeFileSync(path.join(dist, 'cli.mjs'), 'cli v1');
  fs.writeFileSync(path.join(dist, 'mcp.mjs'), 'mcp v1');
  assert.deepEqual(await installAgentFiles(dist, dest), ['cli.mjs', 'mcp.mjs'], 'first start: both, folder created');
  assert.deepEqual(await installAgentFiles(dist, dest), [], 'unchanged: nothing written');
  fs.writeFileSync(path.join(dist, 'mcp.mjs'), 'mcp v2');
  assert.deepEqual(await installAgentFiles(dist, dest), ['mcp.mjs'], 'an update rewrites only the changed file');
  assert.equal(fs.readFileSync(path.join(dest, 'mcp.mjs'), 'utf8'), 'mcp v2');
  assert.deepEqual(fs.readdirSync(dest).sort(), ['cli.mjs', 'mcp.mjs'], 'no temp files left behind');
});

test('connectLines quotes the path, which often has spaces', () => {
  const dir = path.join('/Users/me/Library/Application Support/Code/User/globalStorage/fourounces.agent-sessions-dashboard', 'agent');
  const l = connectLines(dir);
  assert.equal(l.claude, `claude mcp add agent-sessions -s user -- node "${dir}/mcp.mjs"`);
  assert.deepEqual(JSON.parse(l.json), { mcpServers: { 'agent-sessions': { command: 'node', args: [`${dir}/mcp.mjs`] } } });
  assert.equal(l.cli, `node "${dir}/cli.mjs" waiting`);
});

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { addToClaudeCode, claudeAddArgs, connectLines, installAgentFiles } from '../src/agent/install';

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
  // path.join, as connectLines does: \ on Windows, / elsewhere.
  const mcp = path.join(dir, 'mcp.mjs'), cli = path.join(dir, 'cli.mjs');
  assert.equal(l.claude, `claude mcp add agent-sessions -s user -- node "${mcp}"`);
  assert.deepEqual(JSON.parse(l.json), { mcpServers: { 'agent-sessions': { command: 'node', args: [mcp] } } });
  assert.equal(l.cli, `node "${cli}" waiting`);
});

test('addToClaudeCode: added, already there, no claude, failed', async () => {
  const fake = (err: (Error & { code?: unknown }) | null, stdout = '', stderr = '') => {
    const calls: string[][] = [];
    const exec = (file: string, args: string[], cb: (e: typeof err, o: string, x: string) => void) => { calls.push([file, ...args]); cb(err, stdout, stderr); };
    return { exec, calls };
  };
  const mcp = '/Users/me/Library/Application Support/x/agent/mcp.mjs';

  const ok = fake(null, 'Added stdio MCP server agent-sessions with command: node ... to user config');
  assert.equal((await addToClaudeCode(mcp, ok.exec)).status, 'added');
  assert.deepEqual(ok.calls, [['claude', ...claudeAddArgs(mcp)]]);
  assert.deepEqual(claudeAddArgs(mcp), ['mcp', 'add', 'agent-sessions', '-s', 'user', '--', 'node', mcp], 'path passed as one argument, no quoting needed');

  // Claude Code's real answer when it's already there: exit 1 and this line.
  const exists = Object.assign(new Error('Command failed'), { code: 1 });
  assert.equal((await addToClaudeCode(mcp, fake(exists, 'MCP server agent-sessions already exists in user config').exec)).status, 'already');

  const missing = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' });
  assert.equal((await addToClaudeCode(mcp, fake(missing).exec)).status, 'no-claude');

  const bad = await addToClaudeCode(mcp, fake(Object.assign(new Error('Command failed'), { code: 2 }), '', 'Invalid scope').exec);
  assert.deepEqual(bad, { status: 'failed', output: 'Invalid scope' });
});

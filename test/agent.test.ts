import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, before, test } from 'node:test';
import { parseArgs, resolve } from '../src/agent/kit/cli.ts';
import { startMcp, type McpHarness } from '../src/agent/kit/testing.ts';
import { TOOLS, byName } from '../src/agent/tools.ts';

// A synthetic Claude Code config folder:
//   sessions/<pid>.json   one live session (this test's own PID, so it counts as running), waiting
//                         on a permission prompt; one whose process is gone, so it has ended
//   projects/work-api/    their transcripts, with titles and typed prompts
const LIVE = 'aaaa1111-0000-4000-8000-000000000001';
const ENDED = 'bbbb2222-0000-4000-8000-000000000002';
const config = fs.mkdtempSync(path.join(os.tmpdir(), 'as-agent-'));
const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'as-agent-cache-'));
const env = { CLAUDE_CONFIG_DIR: config, AGENT_SESSIONS_CACHE_DIR: cache };

const user = (id: string, text: string) =>
  JSON.stringify({ parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: text }, timestamp: '2026-12-01T12:00:00Z', cwd: '/work/api', sessionId: id });

before(() => {
  Object.assign(process.env, env);
  fs.mkdirSync(path.join(config, 'sessions'));
  const now = Date.now();
  fs.writeFileSync(path.join(config, 'sessions', `${process.pid}.json`), JSON.stringify({
    pid: process.pid, sessionId: LIVE, cwd: '/work/api', startedAt: now - 60_000, entrypoint: 'cli',
    status: 'waiting', statusUpdatedAt: now, waitingFor: 'permission prompt',
  }));
  fs.writeFileSync(path.join(config, 'sessions', '999999.json'), JSON.stringify({
    pid: 999999, sessionId: ENDED, cwd: '/work/api', startedAt: now - 3_600_000, entrypoint: 'claude-vscode', status: 'busy',
  }));
  const dir = path.join(config, 'projects', 'work-api');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${LIVE}.jsonl`), [JSON.stringify({ type: 'custom-title', customTitle: 'Deploy API', sessionId: LIVE }), user(LIVE, 'deploy the api to staging')].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, `${ENDED}.jsonl`), [JSON.stringify({ type: 'ai-title', aiTitle: 'Fix parser', sessionId: ENDED }), user(ENDED, 'fix the flaky parser test'), JSON.stringify({ type: 'last-prompt', lastPrompt: 'fix the flaky parser test', sessionId: ENDED })].join('\n') + '\n');
});

after(() => {
  fs.rmSync(config, { recursive: true, force: true });
  fs.rmSync(cache, { recursive: true, force: true });
});

const run = (name: string, args: Record<string, unknown> = {}) => byName(name)!.run(args as never) as Promise<any>;

test('every tool only reads', () => {
  assert.deepEqual(TOOLS.filter((t) => !t.readOnly).map((t) => t.name), []);
});

test('sessions.waiting: the session on a permission prompt, and nothing else', async () => {
  const list = await run('sessions.waiting');
  assert.equal(list.length, 1);
  assert.equal(list[0].id, LIVE);
  assert.equal(list[0].title, 'Deploy API');
  assert.equal(list[0].waiting_for, 'permission prompt');
  assert.equal(list[0].where, 'Terminal');
  assert.equal(byName('sessions.waiting')!.text!([]), 'Nothing is waiting on you.');
});

test('sessions.list: running only by default; --ended adds ended ones, waiting first', async () => {
  assert.deepEqual((await run('sessions.list')).map((s: any) => s.id), [LIVE]);
  const all = await run('sessions.list', { ended: true });
  assert.deepEqual(all.map((s: any) => [s.id, s.state]), [[LIVE, 'waiting'], [ENDED, 'ended']]);
  assert.ok(all[1].resume, 'an ended session carries its resume command');
  assert.equal((await run('sessions.list', { state: 'ended' }))[0].title, 'Fix parser');
  assert.match(byName('sessions.list')!.text!(all), /Waiting on you \(1\)[\s\S]*Ended \(1\)/);
});

test('session.get: by id prefix or exact title; clear errors otherwise', async () => {
  const s = await run('session.get', { id: 'bbbb' });
  assert.equal(s.id, ENDED);
  assert.equal(s.last_prompt, 'fix the flaky parser test');
  assert.equal((await run('session.get', { id: 'deploy api' })).id, LIVE);
  await assert.rejects(run('session.get', { id: 'zzzz' }), /No session matches "zzzz"/);
  await assert.rejects(run('session.get', { id: 'aa' }), /No session matches/, 'prefixes need 4+ characters');
});

test('session.resume: the command, with a warning when the session is still running', async () => {
  assert.deepEqual(await run('session.resume', { id: ENDED }), { id: ENDED, title: 'Fix parser', command: `cd "/work/api"; claude --resume ${ENDED}` });
  const live = await run('session.resume', { id: LIVE });
  assert.match(live.warning, /still running \(waiting, in Terminal\)/);
});

test('history.search: finds a past session by words from its prompt', async () => {
  const r = await run('history.search', { query: 'flaky parser' });
  assert.equal(r.total, 1);
  assert.equal(r.results[0].id, ENDED);
  assert.match(r.results[0].match, /flaky parser/);
  assert.equal((await run('history.search', { query: 'nothing like this' })).total, 0);
});

test('command line: aliases and free-text queries parse', () => {
  const r = resolve(TOOLS, ['search', 'fix', 'the', 'parser', '--limit', '3'])!;
  assert.equal(r.tool.name, 'history.search');
  assert.deepEqual(parseArgs(r.tool, r.args), { query: 'fix the parser', limit: 3 });
  assert.equal(resolve(TOOLS, ['waiting'])!.tool.name, 'sessions.waiting');
  const get = resolve(TOOLS, ['session', 'get', 'abcd'])!;
  assert.deepEqual(parseArgs(get.tool, get.args), { id: 'abcd' });
});

// The bundled MCP server (built into out-test/ by test/run.mjs), started the way an MCP client starts it.
let mcp: McpHarness | undefined;
after(() => mcp?.close());

test('MCP server: five read-only tools; waiting answers over stdio', async () => {
  mcp = await startMcp(path.resolve('out-test/mcp.mjs'), env);
  const tools = await mcp.tools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'agent_sessions_history_search', 'agent_sessions_resume_command', 'agent_sessions_session_get',
    'agent_sessions_sessions_list', 'agent_sessions_sessions_waiting',
  ]);
  assert.ok(tools.every((t) => t.readOnly));
  // Over MCP the live fixture session's PID is the test runner, which is still running.
  const r = await mcp.call('agent_sessions_sessions_waiting');
  assert.equal(r.isError, false);
  assert.equal(r.json[0].id, LIVE);
  const miss = await mcp.call('agent_sessions_session_get', { id: 'zzzz' });
  assert.equal(miss.isError, true);
});

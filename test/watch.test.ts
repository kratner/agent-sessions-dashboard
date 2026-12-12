import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { WaitingTracker, alert, message, notifyCommand, parseWatchArgs } from '../src/agent/watch.ts';

const A = { id: 'aaaa1111', title: 'Deploy API', waiting_for: 'permission prompt', folder: '/work/api', where: 'Terminal' };
const B = { id: 'bbbb2222', title: 'Fix parser' };

test('alerts once, only after the session has waited --after', () => {
  const t = new WaitingTracker(30_000);
  assert.deepEqual(t.update([A], 0), []);
  assert.deepEqual(t.update([A], 29_000), []);
  assert.deepEqual(t.update([A], 30_000), [A]);
  assert.deepEqual(t.update([A], 90_000), [], 'no repeat while it keeps waiting');
});

test('a prompt answered before --after never alerts; a new wait starts the clock again', () => {
  const t = new WaitingTracker(30_000);
  t.update([A], 0);
  assert.deepEqual(t.update([], 10_000), [], 'answered quickly');
  assert.deepEqual(t.update([A], 20_000), []);
  assert.deepEqual(t.update([A], 49_000), [], 'clock restarted at 20s');
  assert.deepEqual(t.update([A], 50_000), [A]);
  t.update([], 60_000);
  t.update([A], 70_000);
  assert.deepEqual(t.update([A], 100_000), [A], 'waits again after working: alerts again');
});

test('sessions are tracked separately, and --after 0 alerts at once', () => {
  const t = new WaitingTracker(0);
  assert.deepEqual(t.update([A, B], 0), [A, B]);
  assert.deepEqual(t.update([A, B], 5_000), []);
});

test('message names the session, its folder and what it waits for', () => {
  assert.deepEqual(message(A), { title: 'Claude is waiting on you', body: 'Deploy API (api, Terminal): permission prompt' });
  assert.equal(message({ id: 'cccc3333dddd' }).body, 'cccc3333');
});

test('notification commands per platform, quoting safe', () => {
  const [cmd, args] = notifyCommand('T', 'say "hi" \\ there', 'darwin')!;
  assert.equal(cmd, 'osascript');
  assert.equal(args[1], 'display notification "say \\"hi\\" \\\\ there" with title "T"');
  assert.equal(notifyCommand('T', 'b', 'linux')![0], 'notify-send');
  const win = notifyCommand('T', "it's <b> & co", 'win32')!;
  assert.match(win[1].at(-1)!, /it''s &lt;b&gt; &amp; co/);
  assert.equal(notifyCommand('T', 'b', 'aix' as NodeJS.Platform), null);
});

test('options', () => {
  assert.deepEqual(parseWatchArgs([]), { afterSec: 30, everySec: 5, notify: true, test: false });
  assert.deepEqual(parseWatchArgs(['--after', '0', '--every=2', '--run', 'phone', '--no-notify']),
    { afterSec: 0, everySec: 2, notify: false, run: 'phone', test: false });
  assert.throws(() => parseWatchArgs(['--no-notify']), /needs --run/);
  assert.throws(() => parseWatchArgs(['--after', 'soon']), /seconds/);
  assert.throws(() => parseWatchArgs(['--bogus']), /Unknown option --bogus/);
});

test('--run gets the message on stdin and in AGENT_SESSIONS_* variables', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'as-watch-'));
  const out = path.join(dir, 'out.txt');
  await alert(A, { notify: false, run: `cat > "${out}"; printf '%s|%s|%s' "$AGENT_SESSIONS_ID" "$AGENT_SESSIONS_WAITING_FOR" "$AGENT_SESSIONS_FOLDER" >> "${out}"` });
  assert.equal(fs.readFileSync(out, 'utf8'), 'Claude is waiting on you: Deploy API (api, Terminal): permission prompt\naaaa1111|permission prompt|/work/api');
  fs.rmSync(dir, { recursive: true, force: true });
});

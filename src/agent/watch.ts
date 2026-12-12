// `agent-sessions watch`: tells you when a session starts waiting on you, outside VS Code. It checks the same
// sessions the board shows every few seconds; once a session has been waiting for a while (so a prompt you answer
// straight away never alerts), it shows a desktop notification and/or runs your own command (a phone push, a
// chat message, a sound). One alert per wait: a session alerts again only after it has worked and waits again.
// Like everything here it only reads; it never answers or changes a session.
import { spawn } from 'child_process';
import * as path from 'path';
import { byName } from './tools.ts';
import type { Command } from './kit/cli.ts';

/** What the watcher needs about a waiting session (the fields sessions.waiting returns). */
export interface Waiting { id?: string; title?: string; waiting_for?: string; folder?: string; where?: string }

/** Decides which waiting sessions to alert on. Pure: give it the waiting list and the time, it returns the new alerts. */
export class WaitingTracker {
  private seen = new Map<string, { since: number; alerted: boolean }>();
  constructor(private afterMs: number) {}

  update(waiting: Waiting[], now: number): Waiting[] {
    const ids = new Set<string>();
    const due: Waiting[] = [];
    for (const s of waiting) {
      if (!s.id) continue;
      ids.add(s.id);
      let w = this.seen.get(s.id);
      if (!w) this.seen.set(s.id, (w = { since: now, alerted: false }));
      if (!w.alerted && now - w.since >= this.afterMs) { w.alerted = true; due.push(s); }
    }
    for (const id of this.seen.keys()) if (!ids.has(id)) this.seen.delete(id);   // stopped waiting: next wait alerts again
    return due;
  }
}

/** The alert's text: a title and one line saying which session and what it wants. */
export function message(s: Waiting): { title: string; body: string } {
  const where = [s.folder ? path.basename(s.folder) : '', s.where ?? ''].filter(Boolean).join(', ');
  const body = `${s.title || s.id?.slice(0, 8) || 'A session'}${where ? ` (${where})` : ''}${s.waiting_for ? `: ${s.waiting_for}` : ''}`;
  return { title: 'Claude is waiting on you', body };
}

/** A desktop notification with what the system already has: macOS osascript, Windows PowerShell toast, Linux notify-send. */
export function notifyCommand(title: string, body: string, platform = process.platform): [string, string[]] | null {
  if (platform === 'darwin') {
    const q = (t: string) => JSON.stringify(t);   // AppleScript strings take the same quoting as JSON
    return ['osascript', ['-e', `display notification ${q(body)} with title ${q(title)}`]];
  }
  if (platform === 'win32') {
    const x = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, "''");
    const ps = [
      "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null",
      "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null",
      "$x = New-Object Windows.Data.Xml.Dom.XmlDocument",
      `$x.LoadXml('<toast><visual><binding template="ToastGeneric"><text>${x(title)}</text><text>${x(body)}</text></binding></visual></toast>')`,
      // PowerShell's own app id, so the toast shows without registering an app
      "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x))",
    ].join('; ');
    return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]];
  }
  if (platform === 'linux') return ['notify-send', [title, body]];
  return null;
}

/** Runs a command, feeding it `input` on stdin; resolves with its exit code (never throws). */
function exec(cmd: string, args: string[], opts: { shell?: boolean; env?: NodeJS.ProcessEnv; input?: string }): Promise<number> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { shell: opts.shell, env: opts.env, stdio: ['pipe', 'ignore', 'inherit'] });
    p.on('error', (e) => { console.error(`agent-sessions watch: ${cmd}: ${e.message}`); resolve(-1); });
    p.on('close', (code) => resolve(code ?? -1));
    p.stdin.end(opts.input ?? '');
  });
}

/** Sends one alert: the desktop notification (unless turned off) and the --run command, if any. The command gets the
    message on stdin and in AGENT_SESSIONS_* variables. */
export async function alert(s: Waiting, o: { notify: boolean; run?: string }): Promise<void> {
  const { title, body } = message(s);
  const jobs: Promise<number>[] = [];
  const n = o.notify ? notifyCommand(title, body) : null;
  if (n) jobs.push(exec(n[0], n[1], {}));
  if (o.run) {
    jobs.push(exec(o.run, [], {
      shell: true, input: `${title}: ${body}\n`,
      env: {
        ...process.env, AGENT_SESSIONS_MESSAGE: `${title}: ${body}`, AGENT_SESSIONS_ID: s.id ?? '',
        AGENT_SESSIONS_TITLE: s.title ?? '', AGENT_SESSIONS_WAITING_FOR: s.waiting_for ?? '', AGENT_SESSIONS_FOLDER: s.folder ?? '',
      },
    }).then((code) => { if (code !== 0) console.error(`agent-sessions watch: --run command exited with ${code}`); return code; }));
  }
  await Promise.all(jobs);
}

export interface WatchOptions { afterSec: number; everySec: number; notify: boolean; run?: string; test: boolean }

export function parseWatchArgs(argv: string[]): WatchOptions {
  const o: WatchOptions = { afterSec: 30, everySec: 5, notify: true, test: false };
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].split(/=(.*)/s);
    const value = () => {
      const v = inline ?? argv[++i];
      if (v === undefined) throw new Error(`${name} needs a value`);
      return v;
    };
    const seconds = () => {
      const n = Number(value());
      if (!Number.isFinite(n) || n < 0) throw new Error(`${name} takes a number of seconds`);
      return n;
    };
    if (name === '--after') o.afterSec = seconds();
    else if (name === '--every') o.everySec = Math.max(1, seconds());
    else if (name === '--run') o.run = value();
    else if (name === '--no-notify') o.notify = false;
    else if (name === '--test') o.test = true;
    else throw new Error(`Unknown option ${name}. Options: --after --every --run --no-notify --test`);
  }
  if (!o.notify && !o.run) throw new Error('--no-notify needs --run, or there is nothing to alert with');
  return o;
}

const stamp = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export async function watch(o: WatchOptions): Promise<void> {
  if (o.test) {
    await alert({ id: 'test', title: 'Test alert from agent-sessions watch', waiting_for: 'nothing, this is a test' }, o);
    console.log('Sent a test alert.');
    return;
  }
  const waitingTool = byName('sessions.waiting')!;
  const tracker = new WaitingTracker(o.afterSec * 1000);
  console.log(`Watching for sessions waiting on you (alert after ${o.afterSec}s, checking every ${o.everySec}s${o.run ? `, running: ${o.run}` : ''}). Ctrl+C stops.`);
  for (;;) {
    try {
      const waiting = (await waitingTool.run({} as never)) as Waiting[];
      for (const s of tracker.update(waiting, Date.now())) {
        console.log(`${stamp()}  ${message(s).body}`);
        await alert(s, o);
      }
    } catch (e) {
      console.error(`agent-sessions watch: ${(e as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, o.everySec * 1000));
  }
}

export const WATCH_COMMAND: Command = {
  usage: 'agent-sessions watch [--after 30] [--every 5] [--run "<command>"] [--no-notify] [--test]',
  description: 'Keeps running and alerts you when a session has been waiting on you for --after seconds: a desktop notification, '
    + 'and/or your own --run command (it gets the message on stdin and in AGENT_SESSIONS_MESSAGE, _ID, _TITLE, _WAITING_FOR, _FOLDER). '
    + 'One alert per wait. --test sends one alert now and exits.',
  run: async (argv) => watch(parseWatchArgs(argv)),
};

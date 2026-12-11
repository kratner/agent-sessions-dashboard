import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import type { AgentSession } from '../shared/types';
import type { SessionSource } from './SessionSource';
import { log } from '../log';
import { ancestors } from './processInfo';
import { ClaudeCodeReader, claudeConfigDir, resumeCommand } from './claudeCodeReader';

export { claudeConfigDir };

// VS Code side of the Claude Code source: watches for changes and opens sessions in the editor.
// Reading the sessions themselves is ClaudeCodeReader's job (claudeCodeReader.ts), shared with
// the command line and MCP server.

const POLL_MS = 5000;
const CLAUDE_EXTENSION_ID = 'anthropic.claude-code';

export class ClaudeCodeSource implements SessionSource {
  readonly id: string;
  readonly label: string;

  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;

  private readonly reader: ClaudeCodeReader;
  private watcher?: fs.FSWatcher;
  private readonly timer: NodeJS.Timeout;

  constructor(endedWithinMs: () => number, configDir = claudeConfigDir()) {
    this.reader = new ClaudeCodeReader(endedWithinMs, configDir, log);
    this.id = this.reader.id;
    this.label = this.reader.label;
    this.watch();
    // The watcher catches status changes immediately; the poll catches processes that exit
    // without cleaning up their file, and keeps working if the watcher can't be started.
    this.timer = setInterval(() => this.emitter.fire(), POLL_MS);
  }

  private watch(): void {
    try {
      this.watcher = fs.watch(this.reader.sessionsDir, () => this.emitter.fire());
      this.watcher.on('error', () => {
        this.watcher?.close();
        this.watcher = undefined;
      });
    } catch {
      // folder doesn't exist yet: polling covers it
    }
  }

  async list(): Promise<AgentSession[]> {
    if (!this.watcher) this.watch();
    return this.reader.list();
  }

  async open(session: AgentSession): Promise<void> {
    const hasClaudeExtension = !!vscode.extensions.getExtension(CLAUDE_EXTENSION_ID);
    const inThisWindow = !!session.cwd && (vscode.workspace.workspaceFolders ?? []).some((f) => samePath(f.uri.fsPath, session.cwd!));
    const live = session.state !== 'ended';

    // Opening by id focuses the session's tab if it's already open here, or resumes it.
    // Only do that for a live session when it belongs to a VS Code panel in this window;
    // otherwise we'd start a second process on a session that's running somewhere else.
    if (hasClaudeExtension && inThisWindow && (!live || session.surface === 'VS Code')) {
      await vscode.commands.executeCommand('claude-vscode.editor.open', session.id);
      return;
    }

    // A CLI session in one of this window's terminals: bring that terminal to the front.
    if (live && session.surface === 'Terminal' && session.pid) {
      const terminal = await findTerminal(session.pid);
      if (terminal) {
        terminal.show();
        return;
      }
    }

    const where = session.cwd ? ` in ${session.cwd}` : '';
    const waiting = session.waitingFor ? ` It's waiting for: ${session.waitingFor}.` : '';
    const message = !live
      ? `"${session.title}" ended. Resume it from its folder${where}.`
      : session.surface === 'Terminal'
        ? `"${session.title}" is running in a terminal outside this VS Code window (process ${session.pid})${where}.${waiting}`
        : `"${session.title}" is running in ${session.surface ?? 'another process'}${where}.${waiting}`;
    const actions = session.cwd ? ['Open Folder'] : [];
    if (!live) actions.push('Copy Resume Command');
    const choice = await vscode.window.showInformationMessage(message, ...actions);
    if (choice === 'Open Folder' && session.cwd) {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(session.cwd), { forceNewWindow: true });
    } else if (choice === 'Copy Resume Command') {
      await vscode.env.clipboard.writeText(this.resumeCommand(session));
    }
  }

  resumeCommand(session: AgentSession): string {
    return resumeCommand(session);
  }

  /**
   * Ends the session's process. Only a PID this source has verified as the session's own
   * process gets here (list() leaves pid unset otherwise), so a recycled PID is never killed.
   * The transcript stays on disk, so the session can still be resumed afterwards.
   */
  async endProcess(session: AgentSession): Promise<void> {
    if (!session.pid || session.state === 'ended') return;
    log.info(`ending process ${session.pid} for session ${session.id} ("${session.title}")`);
    process.kill(session.pid);
    this.emitter.fire();
  }

  dispose(): void {
    clearInterval(this.timer);
    this.watcher?.close();
    this.emitter.dispose();
  }
}

/** The terminal in this window whose shell is an ancestor of `pid`, if any. */
async function findTerminal(pid: number): Promise<vscode.Terminal | undefined> {
  let chain: number[];
  try {
    chain = [pid, ...(await ancestors(pid))];
  } catch (err) {
    log.error(`could not look up the parents of process ${pid}`, err);
    return undefined;
  }
  for (const terminal of vscode.window.terminals) {
    const shellPid = await terminal.processId;
    if (shellPid && chain.includes(shellPid)) return terminal;
  }
  return undefined;
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    const r = path.resolve(p).replace(/[\\/]+$/, '');
    return process.platform === 'win32' || process.platform === 'darwin' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

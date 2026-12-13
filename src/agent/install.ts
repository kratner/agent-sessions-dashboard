// Gives the command line and MCP server a path that survives updates. They ship in the extension's own
// folder (dist/cli.mjs, dist/mcp.mjs), but that folder's name has the version in it, so an MCP setup
// pointing there would break on the next update. On every start the extension copies them to a folder
// in its global storage, and "Agent Sessions: Connect an Agent" hands out that path.
// No `vscode` imports: unit-tested under plain Node.
import { execFile } from 'child_process';
import * as fsp from 'fs/promises';
import * as path from 'path';

export const AGENT_FILES = ['cli.mjs', 'mcp.mjs'] as const;

/** Copies the bundles from `fromDir` to `toDir` when they differ. Returns the files it wrote. */
export async function installAgentFiles(fromDir: string, toDir: string): Promise<string[]> {
  await fsp.mkdir(toDir, { recursive: true });
  const written: string[] = [];
  for (const name of AGENT_FILES) {
    const from = await fsp.readFile(path.join(fromDir, name));
    const to = path.join(toDir, name);
    const current = await fsp.readFile(to).catch(() => undefined);
    if (current && current.equals(from)) continue;
    // Write beside it and rename, so an agent starting the server mid-update never reads half a file.
    const tmp = `${to}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, from, { mode: 0o755 });
    await fsp.rename(tmp, to);
    written.push(name);
  }
  return written;
}

/** What "Connect an Agent" offers, for the installed folder. */
export function connectLines(dir: string) {
  const mcp = path.join(dir, 'mcp.mjs');
  const cli = path.join(dir, 'cli.mjs');
  return {
    /** Adds the MCP server to Claude Code for every project (user scope). */
    claude: `claude mcp add agent-sessions -s user -- node "${mcp}"`,
    /** For other MCP clients (Claude Desktop, Cursor, …): the usual mcpServers entry. */
    json: JSON.stringify({ mcpServers: { 'agent-sessions': { command: 'node', args: [mcp] } } }, null, 2),
    /** The command line, to run directly or alias as `agent-sessions`. */
    cli: `node "${cli}" waiting`,
    mcp,
    cliPath: cli,
  };
}

/** What `claude mcp add` did: added, already there, no `claude` on the PATH, or another error. */
export type ClaudeAddResult =
  | { status: 'added' | 'already'; output: string }
  | { status: 'no-claude' }
  | { status: 'failed'; output: string };

type Exec = (file: string, args: string[], cb: (err: (Error & { code?: unknown }) | null, stdout: string, stderr: string) => void) => void;
const realExec: Exec = (file, args, cb) => {
  execFile(file, args, { timeout: 30000, windowsHide: true }, (err, out, errOut) => cb(err, String(out), String(errOut)));
};

/** The arguments of `claude mcp add` for the MCP server at `mcp` (user scope: every project). */
export const claudeAddArgs = (mcp: string) => ['mcp', 'add', 'agent-sessions', '-s', 'user', '--', 'node', mcp];

/**
 * Runs `claude mcp add` without a terminal and says what happened. Claude Code exits 1 with
 * "already exists" when the server is there, which counts as connected, not as an error.
 */
export function addToClaudeCode(mcp: string, exec: Exec = realExec): Promise<ClaudeAddResult> {
  return new Promise((resolve) => {
    exec('claude', claudeAddArgs(mcp), (err, stdout, stderr) => {
      const output = `${stdout}\n${stderr}`.trim();
      if (err && err.code === 'ENOENT') return resolve({ status: 'no-claude' });
      if (/already exists/i.test(output)) return resolve({ status: 'already', output });
      resolve(err ? { status: 'failed', output: output || err.message } : { status: 'added', output });
    });
  });
}

/** The installed Node's major version, or undefined when `node` isn't on the PATH. */
export function nodeMajor(): Promise<number | undefined> {
  return new Promise((resolve) => {
    execFile('node', ['--version'], { timeout: 5000, windowsHide: true }, (err, out) => {
      const m = /^v(\d+)\./.exec(String(out).trim());
      resolve(err || !m ? undefined : Number(m[1]));
    });
  });
}

/** The bundles target Node 20. */
export const MIN_NODE = 20;

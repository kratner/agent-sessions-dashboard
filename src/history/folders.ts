// Folders of Claude Code transcripts from other computers, searched alongside this machine's own.
// The extension reads them from the agentSessions.historyFolders setting and writes them to
// config.json beside the installed command line and MCP server, so those search the same folders.
// AGENT_SESSIONS_HISTORY_FOLDERS (the same JSON array) overrides that file, for use without VS Code.
// No `vscode` imports: unit-tested under plain Node.
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type { HistoryFolder } from '../shared/types';
import type { HistorySource } from './historyIndex';

export const AGENT_CONFIG = 'config.json';
export const FOLDERS_ENV = 'AGENT_SESSIONS_HISTORY_FOLDERS';

/** The valid entries of a setting or config value: `{ path, machine }` objects with a path; `~` expanded. */
export function parseHistoryFolders(value: unknown): HistoryFolder[] {
  if (!Array.isArray(value)) return [];
  const out: HistoryFolder[] = [];
  for (const v of value) {
    const p = typeof v === 'string' ? v : typeof v?.path === 'string' ? v.path : '';
    if (!p.trim()) continue;
    // path.join for the ~ case, so Windows gets C:\Users\me\copies, not C:\Users\me/copies. Other paths stay as given.
    const t = p.trim();
    const full = /^~(?=$|[\\/])/.test(t) ? path.join(os.homedir(), t.slice(1)) : t;
    const machine = typeof v?.machine === 'string' && v.machine.trim() ? v.machine.trim() : path.basename(full);
    out.push({ path: full, machine });
  }
  return out;
}

/** This machine's projects folder first, then the other computers' folders. */
export function historySources(projectsDir: string, folders: HistoryFolder[]): HistorySource[] {
  const own = path.resolve(projectsDir);
  return [{ dir: projectsDir }, ...folders.filter((f) => path.resolve(f.path) !== own).map((f) => ({ dir: f.path, machine: f.machine }))];
}

/** The folders the command line and MCP server search: the environment variable, else config.json beside them. */
export function agentHistoryFolders(env: NodeJS.ProcessEnv = process.env, scriptPath: string | undefined = process.argv[1]): HistoryFolder[] {
  const fromEnv = env[FOLDERS_ENV];
  if (fromEnv) {
    try {
      return parseHistoryFolders(JSON.parse(fromEnv));
    } catch {
      return [];
    }
  }
  if (!scriptPath) return [];
  try {
    const config = JSON.parse(fs.readFileSync(path.join(path.dirname(scriptPath), AGENT_CONFIG), 'utf8'));
    return parseHistoryFolders(config?.historyFolders);
  } catch {
    return [];
  }
}

/** Writes the agent config beside the installed bundles (only when it changed). */
export async function writeAgentConfig(dir: string, folders: HistoryFolder[]): Promise<boolean> {
  const file = path.join(dir, AGENT_CONFIG);
  const body = JSON.stringify({ historyFolders: folders }, null, 2) + '\n';
  const current = await fsp.readFile(file, 'utf8').catch(() => undefined);
  if (current === body) return false;
  await fsp.mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, body);
  await fsp.rename(tmp, file);
  return true;
}

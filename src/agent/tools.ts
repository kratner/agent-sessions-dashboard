// Agent Sessions for agents and scripts: one tool list that the four-ounces-agent kit turns into
// the `agent-sessions` command line (cli.ts) and an MCP server (mcp.ts). Every tool only reads:
// like the dashboard, it never starts, stops or changes a session.
import * as os from 'os';
import * as path from 'path';
import { z } from 'zod';
import { compact, findTool, short, tool, type Tool } from './kit/tool.ts';
import { ClaudeCodeReader, claudeConfigDir, resumeCommand } from '../sources/claudeCodeReader';
import { HistoryIndex } from '../history/historyIndex';
import { agentHistoryFolders, historySources } from '../history/folders';
import type { AgentSession, HistoryHit, MatchKind, SessionState } from '../shared/types';

const HOUR = 3600_000;
const STATE_ORDER: SessionState[] = ['waiting', 'busy', 'idle', 'ended'];
const STATE_LABEL: Record<SessionState, string> = { waiting: 'Waiting on you', busy: 'Working', idle: 'Idle', ended: 'Ended' };

/** Where the command line keeps its own history index (the extension keeps a separate one in VS Code's storage). */
export function cacheDir(): string {
  if (process.env.AGENT_SESSIONS_CACHE_DIR) return process.env.AGENT_SESSIONS_CACHE_DIR;
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agent-sessions');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'agent-sessions');
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'agent-sessions');
}

async function sessions(endedWithinHours: number): Promise<AgentSession[]> {
  const list = await new ClaudeCodeReader(() => endedWithinHours * HOUR).list();
  return list.sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || b.updatedAt - a.updatedAt);
}

let index: HistoryIndex | undefined;
async function history(): Promise<HistoryIndex> {
  index ??= new HistoryIndex(historySources(path.join(claudeConfigDir(), 'projects'), agentHistoryFolders()), path.join(cacheDir(), 'history-index-v1.json'));
  await index.refresh();
  return index;
}

/** The last part of a folder path, from this machine or another (Windows paths too). */
const folderBase = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

const iso = (ms: number | undefined) => (ms ? new Date(ms).toISOString() : undefined);

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** What an agent needs about a session, without the board's internals. */
function summary(s: AgentSession, full = false) {
  return compact({
    id: s.id,
    title: s.title,
    state: s.state,
    waiting_for: s.waitingFor,
    status: s.rawStatus && !['busy', 'idle'].includes(s.rawStatus) ? s.rawStatus : undefined,
    where: s.surface,
    folder: s.cwd,
    last_activity: iso(s.updatedAt),
    started: full ? iso(s.startedAt) : undefined,
    pid: full ? s.pid : undefined,
    last_prompt: full ? s.lastPrompt : s.lastPrompt ? short(s.lastPrompt, 120) : undefined,
    resume: s.state === 'ended' ? resumeCommand(s) : undefined,
  });
}

/** A session found only in history may come from another computer: `machine`, and `resume_on` for its resume command. */
type Summary = ReturnType<typeof summary> & { machine?: string; resume_on?: string };

function line(s: Summary): string {
  const bits = [s.title, s.waiting_for ? `waiting for: ${s.waiting_for}` : '', s.where ?? '', s.folder ? path.basename(s.folder) : '', s.last_activity ? ago(Date.parse(s.last_activity)) : ''];
  return `  ${s.id!.slice(0, 8)}  ${bits.filter(Boolean).join(' · ')}`;
}

function grouped(list: Summary[]): string {
  if (!list.length) return 'No sessions.';
  return STATE_ORDER.map((st) => {
    const rows = list.filter((s) => s.state === st);
    return rows.length ? `${STATE_LABEL[st]} (${rows.length})\n${rows.map(line).join('\n')}` : '';
  }).filter(Boolean).join('\n\n');
}

/** Sessions whose id or title is `want` exactly, else whose id starts with it (4+ characters). */
function matching<T>(list: T[], want: string, idOf: (t: T) => string, titleOf: (t: T) => string): T[] {
  const exact = list.filter((t) => idOf(t).toLowerCase() === want || titleOf(t).toLowerCase() === want);
  if (exact.length) return exact;
  return want.length >= 4 ? list.filter((t) => idOf(t).toLowerCase().startsWith(want)) : [];
}

/** Finds one session by full id, id prefix, or exact title, among recent sessions and then the full history. */
async function find(ref: string): Promise<Summary> {
  const want = ref.trim().toLowerCase();
  if (!want) throw new Error('Give a session id, the start of one, or its title.');
  const hits = matching(await sessions(24 * 30), want, (s) => s.id, (s) => s.title);
  if (hits.length > 1) throw new Error(`"${ref}" matches ${hits.length} sessions: ${hits.slice(0, 5).map((s) => `${s.id.slice(0, 8)} ${s.title}`).join('; ')}. Use more of the id.`);
  if (hits.length === 1) return summary(hits[0], true);
  // Older than 30 days: the history index still knows its title and folder.
  const old = matching((await history()).sessions(), want, (h) => h.sessionId, (h) => h.title);
  if (old.length > 1) throw new Error(`"${ref}" matches ${old.length} past sessions. Use more of the id.`);
  if (old.length === 1) {
    const h = old[0];
    return compact({ id: h.sessionId, title: h.title, state: 'ended' as SessionState, machine: h.machine, folder: h.cwd, last_activity: iso(h.lastActivity), resume: resumeCommand({ id: h.sessionId, cwd: h.cwd }), resume_on: h.machine });
  }
  throw new Error(`No session matches "${ref}". Try history.search with a word from it.`);
}

const KIND_LABEL: Record<MatchKind, string> = { prompt: 'your prompt', reply: "Claude's reply", tool: 'a tool call' };

function hitSummary(h: HistoryHit) {
  return compact({
    id: h.sessionId,
    title: h.title,
    machine: h.machine,
    folder: h.cwd,
    last_activity: iso(h.lastActivity),
    matched_in: h.matchedIn,
    match: h.snippet,
    match_from: h.snippetKind,
    subagents: h.subagents.slice(0, 3).map((a) => compact({ label: a.label, type: a.agentType, match: a.snippet, match_from: a.snippetKind })),
    more_subagents: h.subagents.length > 3 ? h.subagents.length - 3 : undefined,
    resume: resumeCommand({ id: h.sessionId, cwd: h.cwd }),
    /** Set for a session from another computer: the resume command works only there. */
    resume_on: h.machine,
  });
}

/** The session this tool runs inside, when an agent calls it (Claude Code sets this for the tools it starts). */
const currentSession = () => process.env.CLAUDE_CODE_SESSION_ID || undefined;

const stateField = z.enum(['waiting', 'busy', 'idle', 'ended']).optional().describe('Only sessions in this state: waiting (on the user), busy (working), idle, ended');

export const TOOLS: Tool[] = [
  tool({
    name: 'sessions.list', title: 'List agent sessions', readOnly: true, aliases: ['ls', 'list'],
    description: 'Claude Code sessions on this machine, the same ones the Agent Sessions board shows: running ones (waiting on the user, working, idle), '
      + 'plus ended ones with --ended. Waiting sessions come first. Each has its id, title, state, what it is waiting for, where it runs (VS Code, Terminal, Background), its folder and last activity.',
    input: {
      state: stateField,
      ended: z.boolean().optional().describe('Include ended sessions'),
      hours: z.number().positive().optional().describe('With ended: how far back, in hours (default 24)'),
    },
    run: async ({ state, ended, hours }) => {
      const list = (await sessions(hours ?? 24)).filter((s) => (state ? s.state === state : ended || s.state !== 'ended'));
      return list.map((s) => summary(s));
    },
    text: grouped,
  }),
  tool({
    name: 'sessions.waiting', title: 'Sessions waiting on you', readOnly: true, aliases: ['waiting', 'needs'],
    description: 'The sessions waiting on the user right now (a permission prompt, a question, an open dialog), most recent first, with what each one is waiting for. Empty when none are.',
    input: {},
    run: async () => (await sessions(0)).filter((s) => s.state === 'waiting').map((s) => summary(s)),
    text: (list: Summary[]) => (list.length ? `Waiting on you (${list.length})\n${list.map(line).join('\n')}` : 'Nothing is waiting on you.'),
  }),
  tool({
    name: 'session.get', title: 'One session', readOnly: true, positional: ['id'], aliases: ['show'],
    description: 'One session by id, the first characters of its id (4 or more), or its exact title: state, folder, where it runs, its full last prompt, and for an ended session the command that resumes it. Looks in the last 30 days, then the full history.',
    input: { id: z.string().describe('Session id, id prefix or exact title') },
    run: async ({ id }) => find(id),
    text: (s: Summary) => [
      `${s.title}  (${s.id})`,
      `${STATE_LABEL[s.state as SessionState]}${s.waiting_for ? `: ${s.waiting_for}` : ''}${s.where ? ` · ${s.where}` : ''}${s.pid ? ` · process ${s.pid}` : ''}`,
      s.machine ? `Ran on: ${s.machine}` : '',
      s.folder ? `Folder: ${s.folder}` : '',
      s.last_activity ? `Last activity: ${s.last_activity} (${ago(Date.parse(s.last_activity))})` : '',
      s.last_prompt ? `Last prompt: ${short(s.last_prompt, 300)}` : '',
      s.resume ? `Resume${s.resume_on ? ` (on ${s.resume_on})` : ''}: ${s.resume}` : '',
    ].filter(Boolean).join('\n'),
  }),
  tool({
    name: 'session.resume', title: 'Resume command', readOnly: true, positional: ['id'], mcp: 'agent_sessions_resume_command',
    description: 'The shell command that resumes a session in its own folder (cd "<folder>"; claude --resume <id>). It only returns the command; it runs nothing. '
      + 'Resuming a session that is still running starts a second process on it, so the result says when the session is live.',
    input: { id: z.string().describe('Session id, id prefix or exact title') },
    run: async ({ id }) => {
      const s = await find(id);
      const warning = s.state !== 'ended'
        ? `This session is still running (${s.state}${s.where ? `, in ${s.where}` : ''}).`
        : s.machine ? `This session ran on ${s.machine}: run the command there.` : undefined;
      return compact({ id: s.id, title: s.title, machine: s.machine, command: resumeCommand({ id: s.id!, cwd: s.folder }), warning });
    },
    text: (r: { command: string; warning?: string }) => (r.warning ? `# ${r.warning}\n` : '') + r.command,
  }),
  tool({
    name: 'history.search', title: 'Search session history', readOnly: true, rest: 'query', aliases: ['search'],
    description: 'Searches every past Claude Code session by its title, folder, the prompts the user typed, Claude\'s replies, and the start of each tool call and its output, '
      + 'including subagent sessions, which roll up to their parent. Also searches folders of sessions copied from other computers, when set up '
      + '(agentSessions.historyFolders in VS Code); those results name the machine, and resume only there. All words must match. '
      + 'Best matches first (found in what the user typed, then in Claude\'s replies, then in tool calls), newest first within each. '
      + 'Leaves out the session making the call. Each result has the matching line and its resume command. The first search builds an index (a few seconds); later ones are instant.',
    input: {
      query: z.string().min(1).describe('Words to find'),
      in: z.enum(['prompts', 'replies', 'all']).optional().describe('What to search: prompts (titles and what the user typed), replies (also Claude\'s replies), all (also tool calls; default)'),
      subagents: z.boolean().optional().describe('Also match subagent transcripts (default true)'),
      include_current: z.boolean().optional().describe('Also list the session making this call (default false)'),
      limit: z.number().int().positive().max(200).optional().describe('Most results to return (default 20)'),
    },
    run: async ({ query, in: scope, subagents, include_current, limit }) => {
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      const current = include_current ? undefined : currentSession();
      const all = (await history()).search(terms, { includeSubagents: subagents ?? true, scope: scope ?? 'all' });
      const hits = current ? all.filter((h) => h.sessionId !== current) : all;
      return compact({
        total: hits.length,
        results: hits.slice(0, limit ?? 20).map(hitSummary),
        left_out: hits.length < all.length ? `this session (${current}), which also matches` : undefined,
      });
    },
    text: (r: { total: number; results: ReturnType<typeof hitSummary>[]; left_out?: string }) => {
      if (!r.total) return 'No past sessions match.' + (r.left_out ? ` (Left out ${r.left_out}.)` : '');
      const rows = r.results.map((h) => [
        `  ${h.id!.slice(0, 8)}  ${h.title} · ${h.machine ? `${h.machine} · ` : ''}${h.folder ? folderBase(h.folder) + ' · ' : ''}${ago(Date.parse(h.last_activity!))}`,
        h.match ? `            ${h.match_from && h.match_from !== 'prompt' ? `[${KIND_LABEL[h.match_from as MatchKind]}] ` : ''}${short(h.match, 100)}` : '',
        ...(h.subagents ?? []).map((a) => `            ↳ ${a.label}${a.match ? `: ${short(a.match, 80)}` : ''}`),
        h.resume_on ? `            resume on ${h.resume_on}: ${h.resume}` : '',
      ].filter(Boolean).join('\n'));
      return `${r.total} session${r.total === 1 ? '' : 's'}${r.total > r.results.length ? `, best ${r.results.length} shown` : ''}\n${rows.join('\n')}`;
    },
  }),
];

export const byName = (name: string) => findTool(TOOLS, name);

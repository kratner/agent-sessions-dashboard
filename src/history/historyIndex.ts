import * as fsp from 'fs/promises';
import * as path from 'path';
import { promisify } from 'util';
import * as zlib from 'zlib';
import type { HistoryHit, HistoryIndexStatus, HistoryScope, MatchKind } from '../shared/types';

// Search index over every Claude Code transcript on the machine, including subagent
// transcripts, plus any folders of transcripts copied from other computers. It stores only
// what search needs: titles, folder, the prompts the user typed, Claude's replies, and the
// start of each tool call and its output (most of a transcript's bytes are tool output).
//
// Local transcripts are append-only, so each one is read once and afterwards only from the
// last complete line onward. Gzipped copies (.jsonl.gz) are re-read whole when they change.
// The index is saved to disk so a restart doesn't rescan.
// No `vscode` imports: this file is unit-tested and benchmarked under plain Node.

const gunzip = promisify(zlib.gunzip);

/** A folder to index: Claude Code's own projects folder, or a copy from another computer. */
export interface HistorySource {
  dir: string;
  /** Unset for this machine's own transcripts. */
  machine?: string;
}

export interface PromptEntry {
  text: string;
  ts: number;
}

export interface TranscriptEntry {
  path: string;
  /** The source folder it came from. */
  root?: string;
  machine?: string;
  size: number;
  mtime: number;
  /** Bytes consumed so far; always at a line boundary. */
  offset: number;
  sessionId: string;
  /** Set for subagent transcripts. */
  agentId?: string;
  cwd?: string;
  aiTitle?: string;
  customTitle?: string;
  agentName?: string;
  /** Subagent metadata from agent-<id>.meta.json. */
  description?: string;
  agentType?: string;
  depth?: number;
  prompts: PromptEntry[];
  /** Claude's text replies. */
  replies?: string[];
  /** The start of each tool call (name and input) and of each tool result. */
  tools?: string[];
}

interface Persisted {
  version: number;
  entries: TranscriptEntry[];
}

const INDEX_VERSION = 2;
const CHUNK = 8 << 20;
const MAX_PROMPT_CHARS = 4000;
const MAX_REPLY_CHARS = 4000;
/** Tool calls and results: ids, paths and names sit at the start; the rest is bulk. */
const MAX_TOOL_CHARS = 400;
/** Lines longer than this (big tool output, file writes) aren't parsed: their start is read as raw text. */
const MAX_PARSED_LINE = 256 << 10;
const SNIPPET_RADIUS = 90;
const LEVELS: MatchKind[] = ['prompt', 'reply', 'tool'];
const SCOPE_LEVEL: Record<HistoryScope, number> = { prompts: 0, replies: 1, all: 2 };

// Blocks Claude Code and the IDE inject into the user's message; not something the user typed.
const INJECTED_TAG = /<((?:system|ide|local-command|command|bash|browser|task|user-prompt)[\w-]*)\b[^>]*>[\s\S]*?<\/\1>/g;

const enc = (s: string) => Buffer.from(s, 'utf8');
const TITLE_MARKERS: [Buffer, keyof TranscriptEntry][] = [
  [enc('{"type":"ai-title"'), 'aiTitle'],
  [enc('{"type":"custom-title"'), 'customTitle'],
  [enc('{"type":"agent-name"'), 'agentName'],
];
const USER_TYPE = enc('"type":"user"');
const ASSISTANT_ROLE = enc('"role":"assistant"');
const TOOL_RESULT = enc('"tool_use_id"');
const SIDECHAIN = enc('"isSidechain":true');
const CONTENT = enc('"content":');

export class HistoryIndex {
  private entries = new Map<string, TranscriptEntry>();
  private haystacks = new Map<string, Haystack>();
  private sources: HistorySource[];
  private running?: Promise<void>;
  private loaded = false;
  private dirty = false;
  status: HistoryIndexStatus = { indexed: 0, total: 0, done: false };

  constructor(
    /** Claude Code's projects folder, or several sources (this machine's first). */
    sources: string | HistorySource[],
    /** Where the index is cached between runs; undefined disables caching (tests). */
    private readonly cacheFile: string | undefined,
    private readonly onProgress: (status: HistoryIndexStatus) => void = () => {},
  ) {
    this.sources = typeof sources === 'string' ? [{ dir: sources }] : sources;
  }

  /** Change the folders searched; the next refresh indexes new ones and drops removed ones. */
  setSources(sources: HistorySource[]): void {
    this.sources = sources;
  }

  /** Bring the index up to date with the transcripts on disk. Concurrent calls share one run. */
  refresh(): Promise<void> {
    this.running ??= this.run().finally(() => (this.running = undefined));
    return this.running;
  }

  private async run(): Promise<void> {
    if (!this.loaded) await this.load();
    const files: ListedFile[] = [];
    for (const source of this.sources) files.push(...(await listTranscripts(source)));
    const seen = new Set(files.map((f) => f.path));
    for (const p of this.entries.keys()) {
      if (!seen.has(p)) {
        this.entries.delete(p);
        this.dirty = true;
      }
    }

    // Most recent first, so recent sessions become searchable soonest on a first scan.
    const stale = files
      .filter((f) => {
        const e = this.entries.get(f.path);
        return !e || e.size !== f.size || e.mtime !== f.mtime;
      })
      .sort((a, b) => b.mtime - a.mtime);

    this.status = { indexed: files.length - stale.length, total: files.length, done: stale.length === 0 };
    this.onProgress(this.status);

    for (const f of stale) {
      try {
        await this.indexFile(f);
      } catch {
        // unreadable or vanished mid-read: try again next refresh
      }
      this.status = { ...this.status, indexed: this.status.indexed + 1 };
      this.onProgress(this.status);
    }
    this.status = { ...this.status, indexed: this.status.total, done: true };
    this.onProgress(this.status);
    if (this.dirty) await this.save();
  }

  private async indexFile(f: ListedFile): Promise<void> {
    let e = this.entries.get(f.path);
    if (!e || f.size < e.offset || f.gz) {
      // New, rewritten shorter than what we read, or compressed (no appending to those): start over.
      e = { path: f.path, root: f.root, machine: f.machine, size: 0, mtime: 0, offset: 0, sessionId: f.sessionId, agentId: f.agentId, prompts: [], replies: [], tools: [] };
      this.entries.set(f.path, e);
    }
    e.root = f.root;
    e.machine = f.machine;
    if (f.metaPath) await readMeta(f.metaPath, e);
    if (f.gz) await readGzipped(e);
    else await readAppended(e, f.size);
    e.size = f.size;
    e.mtime = f.mtime;
    this.haystacks.delete(f.path);
    this.dirty = true;
  }

  private async load(): Promise<void> {
    this.loaded = true;
    if (!this.cacheFile) return;
    try {
      const data = JSON.parse(await fsp.readFile(this.cacheFile, 'utf8')) as Persisted;
      if (data.version === INDEX_VERSION) for (const e of data.entries) this.entries.set(e.path, e);
    } catch {
      // no cache yet, or unreadable: rebuild
    }
  }

  private async save(): Promise<void> {
    if (!this.cacheFile) return;
    const data: Persisted = { version: INDEX_VERSION, entries: [...this.entries.values()] };
    await fsp.mkdir(path.dirname(this.cacheFile), { recursive: true });
    const tmp = `${this.cacheFile}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(data));
    await fsp.rename(tmp, this.cacheFile);
    this.dirty = false;
  }

  // ---- search ------------------------------------------------------------------------

  /**
   * The entries to search: each session once. A session copied from another computer that is
   * also here (or in an earlier source) is taken from the first source that has it.
   */
  private visible(): TranscriptEntry[] {
    const rank = new Map(this.sources.map((s, i) => [s.dir, i]));
    const rankOf = (e: TranscriptEntry) => rank.get(e.root ?? '') ?? (e.machine ? this.sources.length : 0);
    const best = new Map<string, number>();
    for (const e of this.entries.values()) {
      const r = rankOf(e);
      if (r < (best.get(e.sessionId) ?? Infinity)) best.set(e.sessionId, r);
    }
    return [...this.entries.values()].filter((e) => rankOf(e) === best.get(e.sessionId));
  }

  /** Every top-level session in the index (no subagents), newest first: for looking one up by id or title. */
  sessions(): { sessionId: string; title: string; cwd?: string; lastActivity: number; machine?: string }[] {
    const out = [];
    for (const e of this.visible()) {
      if (!e.agentId) out.push({ sessionId: e.sessionId, title: sessionTitle(e), cwd: e.cwd, lastActivity: e.mtime, machine: e.machine });
    }
    return out.sort((a, b) => b.lastActivity - a.lastActivity);
  }

  /**
   * Sessions whose own text, or one of whose subagents' text, contains every term.
   * Subagent matches roll up to their parent session. Best match first (found in what the
   * user typed, then in Claude's replies, then in tool calls), newest first within each.
   */
  search(terms: string[], opts: { includeSubagents: boolean; exclude?: Set<string>; scope?: HistoryScope }): HistoryHit[] {
    if (terms.length === 0) return [];
    const maxLevel = SCOPE_LEVEL[opts.scope ?? 'all'];
    const groups = new Map<string, { parent?: TranscriptEntry; subs: TranscriptEntry[] }>();
    for (const e of this.visible()) {
      if (opts.exclude?.has(e.sessionId)) continue;
      let g = groups.get(e.sessionId);
      if (!g) groups.set(e.sessionId, (g = { subs: [] }));
      if (e.agentId) g.subs.push(e);
      else g.parent = e;
    }

    const hits: (HistoryHit & { level: number })[] = [];
    for (const [sessionId, g] of groups) {
      const parentLevel = g.parent ? this.matchLevel(g.parent, terms, maxLevel) : -1;
      const subMatches = opts.includeSubagents
        ? g.subs.map((s) => ({ s, level: this.matchLevel(s, terms, maxLevel) })).filter((m) => m.level >= 0)
        : [];
      if (parentLevel < 0 && subMatches.length === 0) continue;
      const level = Math.min(...[parentLevel, ...subMatches.map((m) => m.level)].filter((l) => l >= 0));
      const lastActivity = Math.max(g.parent?.mtime ?? 0, ...g.subs.map((s) => s.mtime));
      const own = parentLevel >= 0 && g.parent ? this.snippet(g.parent, terms, parentLevel) : undefined;
      const anyEntry = g.parent ?? g.subs[0];
      hits.push({
        level,
        sessionId,
        title: g.parent ? sessionTitle(g.parent) : sessionId.slice(0, 8),
        cwd: g.parent?.cwd ?? g.subs[0]?.cwd,
        lastActivity,
        matchedIn: LEVELS[level],
        machine: anyEntry?.machine,
        snippet: own?.text,
        snippetKind: own?.kind,
        subagents: subMatches
          .sort((a, b) => a.level - b.level || b.s.mtime - a.s.mtime)
          .map(({ s, level: l }) => {
            const sn = this.snippet(s, terms, l);
            return {
              agentId: s.agentId!,
              label: s.description || s.agentType || truncate(s.prompts[0]?.text, 60) || 'subagent',
              agentType: s.agentType,
              depth: s.depth ?? 1,
              snippet: sn?.text,
              snippetKind: sn?.kind,
            };
          }),
      });
    }
    hits.sort((a, b) => a.level - b.level || b.lastActivity - a.lastActivity);
    return hits.map(({ level: _level, ...h }) => h);
  }

  private haystack(e: TranscriptEntry): Haystack {
    let h = this.haystacks.get(e.path);
    if (!h || h.size !== e.size) {
      const prompts = e.prompts.map((p) => p.text.toLowerCase());
      const replies = (e.replies ?? []).map((t) => t.toLowerCase());
      const tools = (e.tools ?? []).map((t) => t.toLowerCase());
      const meta = [e.customTitle, e.agentName, e.aiTitle, e.description, e.agentType, e.cwd].filter(Boolean).join('\n').toLowerCase();
      h = {
        size: e.size,
        levels: [[meta, ...prompts].join('\n'), replies.join('\n'), tools.join('\n')],
        parts: [prompts, replies, tools],
      };
      this.haystacks.set(e.path, h);
    }
    return h;
  }

  /**
   * The lowest level (0 prompts and titles, 1 replies, 2 tools) by which every term has been
   * found, each term in its own best place; -1 if some term isn't found up to `maxLevel`.
   */
  private matchLevel(e: TranscriptEntry, terms: string[], maxLevel: number): number {
    const { levels } = this.haystack(e);
    let level = 0;
    for (const t of terms) {
      let found = -1;
      for (let l = 0; l <= maxLevel; l++) {
        if (levels[l].includes(t)) {
          found = l;
          break;
        }
      }
      if (found < 0) return -1;
      level = Math.max(level, found);
    }
    return level;
  }

  /** An excerpt of the text containing the most terms, up to `maxLevel` (lower level, then latest, wins a tie). */
  private snippet(e: TranscriptEntry, terms: string[], maxLevel: number): { text: string; kind: MatchKind } | undefined {
    const { parts } = this.haystack(e);
    const originals = [e.prompts.map((p) => p.text), e.replies ?? [], e.tools ?? []];
    let best: { level: number; i: number } | undefined;
    let bestScore = 0;
    for (let l = 0; l <= maxLevel; l++) {
      parts[l].forEach((p, i) => {
        const score = terms.filter((t) => p.includes(t)).length;
        if (score > bestScore || (score > 0 && score === bestScore && best?.level === l)) {
          best = { level: l, i };
          bestScore = score;
        }
      });
    }
    if (!best) return undefined;
    return { text: excerpt(originals[best.level][best.i], terms), kind: LEVELS[best.level] };
  }

  /** For tests and diagnostics. */
  get size(): number {
    return this.entries.size;
  }
}

interface Haystack {
  size: number;
  /** Lowercased text per level: titles + prompts, replies, tools. */
  levels: [string, string, string];
  parts: [string[], string[], string[]];
}

interface ListedFile {
  path: string;
  root: string;
  machine?: string;
  gz: boolean;
  size: number;
  mtime: number;
  sessionId: string;
  agentId?: string;
  metaPath?: string;
}

/** A transcript file name (.jsonl, or .jsonl.gz in a copy), without the extension; undefined for anything else. */
function transcriptId(name: string): { id: string; gz: boolean } | undefined {
  if (name.endsWith('.jsonl')) return { id: name.slice(0, -6), gz: false };
  if (name.endsWith('.jsonl.gz')) return { id: name.slice(0, -9), gz: true };
  return undefined;
}

async function listTranscripts(source: HistorySource): Promise<ListedFile[]> {
  const out: ListedFile[] = [];
  const base = { root: source.dir, machine: source.machine };
  let folders;
  try {
    folders = await fsp.readdir(source.dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const folder of folders) {
    if (!folder.isDirectory()) continue;
    const dir = path.join(source.dir, folder.name);
    let items;
    try {
      items = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of items) {
      const t = item.isFile() ? transcriptId(item.name) : undefined;
      if (t) {
        const stat = await statOrUndefined(path.join(dir, item.name));
        if (stat) out.push({ ...base, gz: t.gz, path: path.join(dir, item.name), size: stat.size, mtime: stat.mtimeMs, sessionId: t.id });
      } else if (item.isDirectory()) {
        // <session id>/subagents/agent-<agent id>.jsonl (+ .meta.json)
        const subDir = path.join(dir, item.name, 'subagents');
        let subs: string[];
        try {
          subs = await fsp.readdir(subDir);
        } catch {
          continue;
        }
        for (const name of subs) {
          const st = name.startsWith('agent-') ? transcriptId(name) : undefined;
          if (!st) continue;
          const agentId = st.id.slice('agent-'.length);
          const p = path.join(subDir, name);
          const stat = await statOrUndefined(p);
          if (!stat) continue;
          const meta = `agent-${agentId}.meta.json`;
          out.push({ ...base, gz: st.gz, path: p, size: stat.size, mtime: stat.mtimeMs, sessionId: item.name, agentId, metaPath: subs.includes(meta) ? path.join(subDir, meta) : undefined });
        }
      }
    }
  }
  return out;
}

async function statOrUndefined(p: string) {
  try {
    return await fsp.stat(p);
  } catch {
    return undefined;
  }
}

async function readMeta(metaPath: string, e: TranscriptEntry): Promise<void> {
  try {
    const m = JSON.parse(await fsp.readFile(metaPath, 'utf8'));
    if (typeof m.description === 'string') e.description = m.description;
    if (typeof m.agentType === 'string') e.agentType = m.agentType;
    if (typeof m.spawnDepth === 'number') e.depth = m.spawnDepth;
  } catch {
    // undocumented file: absent or changed format just means no label
  }
}

/** Reads a whole gzipped transcript. */
async function readGzipped(e: TranscriptEntry): Promise<void> {
  const data = await gunzip(await fsp.readFile(e.path));
  const last = data.lastIndexOf(10);
  scanLines(data, last < 0 ? data.length : last, e);
  // A copy may end without a newline: its last line is complete all the same.
  if (last >= 0 && last + 1 < data.length) scanLine(data, last + 1, data.length, e);
}

/** Reads complete lines from e.offset to `size`, updating the entry. */
async function readAppended(e: TranscriptEntry, size: number): Promise<void> {
  if (size <= e.offset) return;
  const handle = await fsp.open(e.path, 'r');
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    let pos = e.offset;
    let carry: Buffer | undefined;
    while (pos < size) {
      const { bytesRead } = await handle.read(buf, 0, Math.min(CHUNK, size - pos), pos);
      if (bytesRead === 0) break;
      pos += bytesRead;
      const data = carry ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
      const lastNewline = data.lastIndexOf(10);
      if (lastNewline < 0) {
        carry = Buffer.from(data);
        continue;
      }
      scanLines(data, lastNewline, e);
      carry = lastNewline + 1 < data.length ? Buffer.from(data.subarray(lastNewline + 1)) : undefined;
      e.offset = pos - (carry?.length ?? 0);
      // Let the extension host breathe between chunks of a large transcript.
      await new Promise((r) => setImmediate(r));
    }
  } finally {
    await handle.close();
  }
}

function scanLines(data: Buffer, end: number, e: TranscriptEntry): void {
  let start = 0;
  while (start < end) {
    let nl = data.indexOf(10, start);
    if (nl < 0 || nl > end) nl = end;
    if (nl > start) scanLine(data, start, nl, e);
    start = nl + 1;
  }
}

function startsWith(data: Buffer, start: number, end: number, marker: Buffer): boolean {
  return end - start >= marker.length && data.compare(marker, 0, marker.length, start, start + marker.length) === 0;
}

/** Whether `needle` occurs in the first `limit` bytes of the line. Searches only those bytes: a miss must not scan the rest of the chunk. */
function within(data: Buffer, start: number, end: number, limit: number, needle: Buffer): boolean {
  return data.subarray(start, Math.min(end, start + limit)).indexOf(needle) >= 0;
}

function scanLine(data: Buffer, start: number, end: number, e: TranscriptEntry): void {
  for (const [marker, field] of TITLE_MARKERS) {
    if (startsWith(data, start, end, marker)) {
      const o = parse(data, start, end);
      const v = o?.aiTitle ?? o?.customTitle ?? o?.agentName;
      if (typeof v === 'string' && v) (e as unknown as Record<string, unknown>)[field] = v;
      return;
    }
  }
  // Cheap byte checks first: only user and assistant messages get parsed.
  const isUser = within(data, start, end, 600, USER_TYPE);
  const isAssistant = !isUser && within(data, start, end, 1500, ASSISTANT_ROLE);
  if (!isUser && !isAssistant) return;
  const isToolResult = isUser && within(data, start, end, 1200, TOOL_RESULT);
  if (!e.agentId && within(data, start, end, 300, SIDECHAIN)) return; // old transcripts kept subagent turns inline
  if (end - start > MAX_PARSED_LINE && (isAssistant || isToolResult)) {
    // Huge output or a file write: keep the start of its content, as raw text.
    const text = rawContentStart(data, start, end);
    if (text) (e.tools ??= []).push(text);
    return;
  }
  const o = parse(data, start, end);
  if (!o || o.isMeta || o.isCompactSummary) return;
  if (!e.agentId && o.isSidechain) return;
  const content = o.message?.content;
  if (isAssistant) {
    for (const p of Array.isArray(content) ? content : []) {
      if (p?.type === 'text' && typeof p.text === 'string' && p.text.trim()) (e.replies ??= []).push(cap(p.text.trim(), MAX_REPLY_CHARS));
      else if (p?.type === 'tool_use') (e.tools ??= []).push(cap(`${p.name ?? 'tool'} ${JSON.stringify(p.input ?? {})}`, MAX_TOOL_CHARS));
    }
    return;
  }
  if (o.type !== 'user') return;
  if (isToolResult) {
    for (const p of Array.isArray(content) ? content : []) {
      if (p?.type !== 'tool_result') continue;
      const text = toolResultText(p.content);
      if (text) (e.tools ??= []).push(cap(text, MAX_TOOL_CHARS));
    }
    return;
  }
  if (!e.cwd && typeof o.cwd === 'string') e.cwd = o.cwd;
  const text = promptText(content);
  if (!text) return;
  const ts = Date.parse(o.timestamp) || 0;
  e.prompts.push({ text: cap(text, MAX_PROMPT_CHARS), ts });
}

const cap = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

/** The text parts of a tool result (images and tool references carry nothing to search). */
function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .filter((p) => p?.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n')
    .trim();
}

/** The first few hundred characters after a long line's "content": key, JSON escapes loosened. */
function rawContentStart(data: Buffer, start: number, end: number): string | undefined {
  const rel = data.subarray(start, Math.min(end, start + 4096)).indexOf(CONTENT);
  if (rel < 0) return undefined;
  const from = start + rel + CONTENT.length;
  const raw = data.toString('utf8', from, Math.min(end, from + MAX_TOOL_CHARS * 2));
  const text = raw
    .replace(/\\[nrt]/g, ' ')
    .replace(/\\(["\\/])/g, '$1')
    .replace(/[{}[\]]|"(?:type|text|tool_use_id|content|id|name|input)":/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? cap(text, MAX_TOOL_CHARS) : undefined;
}

function parse(data: Buffer, start: number, end: number): any {
  try {
    return JSON.parse(data.toString('utf8', start, end));
  } catch {
    return undefined;
  }
}

/** What the user typed: text parts only, with IDE/system injections removed. */
export function promptText(content: unknown): string {
  const parts: string[] =
    typeof content === 'string'
      ? [content]
      : Array.isArray(content)
        ? content.filter((p) => p?.type === 'text' && typeof p.text === 'string').map((p) => p.text)
        : [];
  return parts
    .map((t) => t.replace(INJECTED_TAG, '').trim())
    .filter((t) => t && !t.startsWith('[Request interrupted'))
    .join('\n')
    .trim();
}

export function sessionTitle(e: TranscriptEntry): string {
  return e.customTitle || e.agentName || e.aiTitle || truncate(e.prompts[0]?.text, 80) || e.sessionId.slice(0, 8);
}

function truncate(text: string | undefined, max: number): string | undefined {
  if (!text) return undefined;
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

export function excerpt(text: string, terms: string[]): string {
  const one = text.replace(/\s+/g, ' ').trim();
  const lower = one.toLowerCase();
  const first = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0));
  if (!Number.isFinite(first)) return truncate(one, SNIPPET_RADIUS * 2) ?? '';
  const from = Math.max(0, first - SNIPPET_RADIUS);
  const to = Math.min(one.length, first + SNIPPET_RADIUS);
  return `${from > 0 ? '…' : ''}${one.slice(from, to).trim()}${to < one.length ? '…' : ''}`;
}

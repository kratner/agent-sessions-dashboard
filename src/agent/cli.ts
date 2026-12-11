// `agent-sessions`: the command line for Agent Sessions. Commands come from tools.ts through the
// four-ounces-agent kit (kit/cli.ts). Bundled to dist/cli.mjs; see `agent-sessions help`.
import { runCli } from './kit/cli.ts';
import { TOOLS } from './tools.ts';

await runCli({
  bin: 'agent-sessions', tools: TOOLS,
  intro: 'agent-sessions — your Claude Code sessions from the terminal: who is waiting on you, what is running, and your past sessions.',
  footer: 'Read-only: it never starts, stops or changes a session.',
});

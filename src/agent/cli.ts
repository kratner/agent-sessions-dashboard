// `agent-sessions`: the command line for Agent Sessions. Commands come from tools.ts through the
// four-ounces-agent kit (kit/cli.ts). Bundled to dist/cli.mjs; see `agent-sessions help`.
import { runCli } from './kit/cli.ts';
import { TOOLS } from './tools.ts';
import { WATCH_COMMAND } from './watch.ts';

await runCli({
  bin: 'agent-sessions', tools: TOOLS, commands: { watch: WATCH_COMMAND }, commandsHeading: 'Alerts',
  intro: 'agent-sessions — your Claude Code sessions from the terminal: who is waiting on you, what is running, and your past sessions.',
  footer: 'Read-only: it never starts, stops, answers or changes a session.',
});

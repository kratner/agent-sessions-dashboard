// The Agent Sessions MCP server (stdio), from the same tools as the command line. Bundled to dist/mcp.mjs.
// Add it to Claude Code with: claude mcp add agent-sessions -s user -- node <path>/dist/mcp.mjs
import { serveMcp } from './kit/mcp.ts';
import { TOOLS } from './tools.ts';

await serveMcp({
  name: 'agent-sessions', prefix: 'agent_sessions', tools: TOOLS,
  instructions: 'The Claude Code sessions on this machine, as the Agent Sessions board shows them. '
    + 'agent_sessions_sessions_waiting answers "is anything waiting on me?"; agent_sessions_sessions_list shows what is running; '
    + 'agent_sessions_history_search finds a past session by a word from its prompts, and agent_sessions_resume_command gives the line that resumes it. '
    + 'Everything here only reads. Resuming is for the user to run; don\'t resume a session that is still running.',
});

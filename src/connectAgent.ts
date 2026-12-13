import * as vscode from 'vscode';
import { log } from './log';
import { addToClaudeCode, connectLines, installAgentFiles, MIN_NODE, nodeMajor } from './agent/install';
import { parseHistoryFolders, writeAgentConfig } from './history/folders';

// "Agent Sessions: Connect an Agent": lets Claude (or any MCP client or script) read the board through
// the bundled MCP server and command line. Installing copies the bundles to a path that survives updates;
// connecting only copies a line or, if asked, runs `claude mcp add` in the background and says what happened.

/** The folder the agent files are kept in, outside the versioned extension folder. */
export const agentDir = (context: vscode.ExtensionContext) => vscode.Uri.joinPath(context.globalStorageUri, 'agent').fsPath;

/** Copies dist/cli.mjs and dist/mcp.mjs to agentDir when they changed (every start; cheap when they didn't). */
export async function installAgent(context: vscode.ExtensionContext): Promise<void> {
  try {
    const written = await installAgentFiles(vscode.Uri.joinPath(context.extensionUri, 'dist').fsPath, agentDir(context));
    if (written.length) log.info(`agent files updated in ${agentDir(context)}: ${written.join(', ')}`);
  } catch (err) {
    log.error('could not install the agent command line and MCP server', err);
  }
  await syncAgentConfig(context);
}

/** Hands the history folders setting to the command line and MCP server (config.json beside them). */
export async function syncAgentConfig(context: vscode.ExtensionContext): Promise<void> {
  try {
    const folders = parseHistoryFolders(vscode.workspace.getConfiguration('agentSessions').get('historyFolders'));
    if (await writeAgentConfig(agentDir(context), folders)) log.info(`agent config updated: ${folders.length} history folder(s)`);
  } catch (err) {
    log.error('could not write the agent config', err);
  }
}

export async function connectAgent(context: vscode.ExtensionContext): Promise<void> {
  await installAgent(context);
  const lines = connectLines(agentDir(context));
  const node = await nodeMajor();

  type Item = vscode.QuickPickItem & { run: () => Promise<unknown> };
  const copy = (text: string, what: string) => async () => {
    await vscode.env.clipboard.writeText(text);
    void vscode.window.showInformationMessage(`Copied ${what}.`);
  };
  const items: Item[] = [
    {
      label: '$(terminal) Add to Claude Code',
      description: 'runs claude mcp add',
      detail: lines.claude,
      run: async () => {
        // Runs in the background, so no terminal is left open (one that VS Code later flags as
        // needing a relaunch whenever another extension changes the terminal environment).
        const result = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Adding Agent Sessions to Claude Code…' },
          () => addToClaudeCode(lines.mcp));
        log.info(`claude mcp add: ${result.status}${'output' in result && result.output ? ` (${result.output})` : ''}`);
        const tryIt = 'Start a new Claude Code session and ask "is anything waiting on me?".';
        switch (result.status) {
          case 'added':
            return void vscode.window.showInformationMessage(`Connected: Agent Sessions is added to Claude Code for every project. ${tryIt}`);
          case 'already':
            return void vscode.window.showInformationMessage(`Already connected: Claude Code has Agent Sessions for every project. ${tryIt}`);
          case 'no-claude': {
            // \`claude\` isn't on the extension's PATH (it may still be on the shell's): fall back to a terminal.
            const t = vscode.window.createTerminal({ name: 'Agent Sessions: connect' });
            t.show();
            t.sendText(lines.claude, true);
            return void vscode.window.showInformationMessage(
              `Running claude mcp add in a terminal. ${tryIt} If it says agent-sessions already exists, it was already connected.`);
          }
          case 'failed': {
            const go = await vscode.window.showErrorMessage(
              `Couldn't add Agent Sessions to Claude Code: ${result.output.split('\n')[0]}`, 'Copy the Command', 'Show Log');
            if (go === 'Copy the Command') await copy(lines.claude, 'the claude mcp add command')();
            if (go === 'Show Log') log.show();
            return;
          }
        }
      },
    },
    { label: '$(copy) Copy the Claude Code command', detail: lines.claude, run: copy(lines.claude, 'the claude mcp add command') },
    { label: '$(json) Copy MCP settings for another app', description: 'Claude Desktop, Cursor, …', detail: 'an mcpServers entry', run: copy(lines.json, 'the MCP settings') },
    { label: '$(console) Copy the command line', description: 'for scripts and your terminal', detail: lines.cli, run: copy(lines.cli, 'the command line') },
  ];

  const pick = await vscode.window.showQuickPick(items, {
    title: 'Connect an agent to Agent Sessions',
    placeHolder: 'Let Claude or a script see your sessions: who is waiting on you, what is running, and your history. Read-only.',
    matchOnDetail: true,
  });
  if (!pick) return;
  if (node === undefined || node < MIN_NODE) {
    const go = await vscode.window.showWarningMessage(
      node === undefined
        ? `Agent Sessions' MCP server and command line run on Node.js ${MIN_NODE} or later, and \`node\` wasn't found. Install Node.js first, or the agent won't be able to start it.`
        : `Agent Sessions' MCP server and command line need Node.js ${MIN_NODE} or later; this machine has Node.js ${node}.`,
      'Continue Anyway', 'Get Node.js');
    if (go === 'Get Node.js') return void vscode.env.openExternal(vscode.Uri.parse('https://nodejs.org/'));
    if (go !== 'Continue Anyway') return;
  }
  await pick.run();
}

<p align="center"><img src="media/icon.png" width="96" alt="Agent Sessions Dashboard icon"></p>

# Agent Sessions Dashboard

**A Four Ounces tool** · [Source on GitHub](https://github.com/kratner/agent-sessions-dashboard) · [▶ Watch the demo](https://youtu.be/Xb4gvQAwykY)

See every AI coding agent session you have running, as a Kanban board or a list, and spot the one that's waiting on you.

Works with Claude Code today, and built so other agents can be added as sources. Called Agent Workspace Dashboard up to 0.7.2.

[![Agent Sessions in action: a session moves to Waiting on you, then search, history search, the List view and the paper look](media/screenshots/demo.gif)](https://youtu.be/Xb4gvQAwykY)

## Features

![Kanban view: sessions grouped into Waiting on you, Working, Idle and Ended](media/screenshots/kanban-brand.png)

- **Kanban and List views.** Sessions are grouped by state: Waiting on you, Working, Idle and Ended. Switch views in the header; the dashboard remembers your choice for each workspace.
- **Columns your way.** In the List view, drag a column's edge to resize it, and use **Columns** to show, hide and reorder columns, including optional Last prompt, Path, Agent and Started columns. The layout is saved for all your workspaces.
- **Know what needs you.** A session waiting for your reply or approval gets its own column, a highlighted card and a count in the status bar. The card says what it's waiting for, such as a permission prompt or an open dialog.
- **Search.** Filter either view as you type, by title, prompt, folder, where it runs or state. Matches are highlighted.
- **Search your whole history.** Switch on **History** to search every past agent session on the machine (or on your other computers, from a synced copy), including what Claude said and what its subagents did, and resume any of them.
- **Live.** Cards move as sessions change state. You never need to refresh.
- **Every session, wherever it runs.** It shows agents in VS Code panels, in a terminal and in the background, across all your project folders.
- **Click to open.** Clicking a card brings a session in this window to the front: its editor tab, or the terminal it's running in. An ended session is resumed. For a session running elsewhere, it tells you where.
- **Resume ended sessions.** **Copy resume** puts the agent's resume command for that session (for Claude Code, `claude --resume`) on your clipboard.
- **For agents and scripts too.** Claude, or any script, can ask what the board shows: who's waiting on you, what's running, and your past sessions. Run **Agent Sessions: Connect an Agent** to add the built-in MCP server to Claude Code, or use the `agent-sessions` command line. See [For agents and scripts](#for-agents-and-scripts).
- **Clear out orphans.** The **×** on a card (or **Remove** in the list) hides a session, or ends its process when nothing else can reach it, such as a closed desktop-app chat whose process is still running. A hidden session comes back if it does anything new; **N hidden** in the toolbar shows hidden sessions again, with **Unhide**.
- **Two looks.** The Four Ounces look by default (warm ink, or warm paper when VS Code uses a light theme, with Old Gold marking what needs you), or follow your VS Code color theme.
- **Easy to install and update.** Install it from the VS Code Marketplace, which keeps it up to date.
- **Local, and hands-off unless you ask.** It reads files your agents already write on your machine, and none of your data leaves the machine. It never starts or changes a session. The one exception is **End Process** on a card, which stops an orphaned session's process when you choose it; the conversation stays on disk and can still be resumed. The agent tools (MCP server and command line) only read. The history index is stored locally, in the extension's own storage. Its only network requests are for updates: copies installed from a `.vsix` ask GitHub once a day for the latest release, sending nothing about you (you can turn this off), and download it if you choose to update. On Windows it also asks PowerShell about running processes; see [How it works](#how-it-works).

![List view](media/screenshots/list-brand.png)

## Install

Install it from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=fourounces.agent-sessions-dashboard): in VS Code, open the Extensions view, search for **Agent Sessions Dashboard** and click **Install**. Or run:

```sh
code --install-extension fourounces.agent-sessions-dashboard
```

**Without the Marketplace** (Cursor, VSCodium and other editors that use Open VSX, or an offline machine): download the `.vsix` from the [latest release](https://github.com/kratner/agent-sessions-dashboard/releases/latest), then run `code --install-extension <file>.vsix`. Or in VS Code: Extensions view → **…** menu → **Install from VSIX…**

There are also one-line installers for Windows and macOS/Linux, which check the download against the SHA-256 checksum GitHub publishes; see [DEVELOPMENT.md](DEVELOPMENT.md#one-line-installers). To build from source instead, see [DEVELOPMENT.md](DEVELOPMENT.md#install-from-source).

**Upgrading from 0.6.x?** Earlier versions were installed by hand as `kratner.agent-workspace-dashboard`. The first time the new version starts, it removes that old copy and asks you to reload the window.

## Updates

- **From the Marketplace:** VS Code updates the extension by itself.
- **Installed from a `.vsix`:** about once a day the extension asks GitHub whether there's a newer release. If there is, a notification offers:
  - **Update:** installs it from the Marketplace, so VS Code keeps it updated from then on. If the Marketplace can't be reached, it downloads the release's `.vsix` instead and installs it only if it matches the SHA-256 checksum GitHub publishes for it; otherwise it stops and says why.
  - **Release Notes.**
  - **Skip This Version.**
- **Any time:** run **Agent Sessions: Check for Updates**.
- **To turn the daily check off,** set `agentSessions.checkForUpdates` to `false`. Marketplace installs skip it already.

## Getting started

1. Have [Claude Code](https://claude.com/claude-code) installed, as the VS Code extension, the CLI, or both.
2. Open the dashboard:
   - click the robot icon in the status bar, or
   - run **Agent Sessions: Open Dashboard** from the Command Palette.
3. Start or continue a Claude Code session. Its card appears within a few seconds.

**[▶ Watch the 34-second demo](https://youtu.be/Xb4gvQAwykY)**

[![Watch the demo on YouTube](https://img.youtube.com/vi/Xb4gvQAwykY/maxresdefault.jpg)](https://youtu.be/Xb4gvQAwykY)

## Searching

Type in the search box in the header, or press `/` or Ctrl+F (⌘F on macOS) to jump to it. Both views filter as you type.

- **What it searches:** each session's title, last prompt, folder path, where it runs (VS Code, Terminal, Background) and state (Waiting on you, Working, Idle, Ended). So `waiting` or `terminal` works as a query too.
- **Several words:** a session must contain all of them. `api waiting` finds the waiting session in the `api` folder.
- **Matches are highlighted.** In the List view, which has no prompt column, a prompt that matched appears under the title while you search.
- **Your search stays** when you switch tabs and come back. Press Esc in the box to clear it.
- **Scope:** search covers the sessions on the dashboard, meaning running ones plus those ended within `agentSessions.endedWithinHours`. To go further back, switch on History.

![Searching for "api"](media/screenshots/search-brand.png)

### Searching history

Click **History** next to the search box. While it's on, a **From history** section lists matching past sessions below the current ones, best matches first.

- **What it searches:** every Claude Code session on this machine. For each one it reads the title, the folder, **every prompt you typed**, **Claude's replies**, and the start of **each tool call and its output** (the first 400 characters: where ids, file paths and ticket numbers usually are). So a session turns up even when the thing you're looking for, say a ticket id, was only ever in Claude's answer or in a tool call.
- **Order:** sessions where every word is in a title or something you typed come first, then those that also need Claude's replies, then those that also need tool calls. Newest first within each. A line from a reply is marked **Claude:**, one from a tool call **Tool:**. The `agentSessions.historySearchIn` setting narrows the search to prompts only, or prompts and replies.
- **Other computers:** Claude Code keeps each session only on the computer it ran on. If you sync a copy of another computer's `~/.claude/projects` folder (`.jsonl` files, or gzipped `.jsonl.gz`), add it to `agentSessions.historyFolders` with the computer's name, and its sessions are searched too. Their rows carry the computer's name; clicking one (or **Copy resume**) gives you the command to run there, since a session can only be resumed where it ran. A session that's on both computers is listed once, from this one.
- **Results:** each row shows the session's title, folder, date and the line that matched. Click a row to resume the session, or use **Copy resume** to get the terminal command.
- **Subagents:** work done inside a subagent counts too. A match there appears under its parent session, as **↳ Found in subagent: *task description***, with the matching line. If several subagents match, the first one is shown with **+N more subagents** to expand. Untick **Include subagents** to search only top-level sessions.
- **Lots of matches:** up to 150 results all show. Above that you see the 25 best first, with a **Show all** button; the rest then load as you scroll. The `agentSessions.historyResultThreshold` setting moves that cut-off anywhere from 100 to 200.
- **Indexing:**
  - The first time you search history, the extension builds an index of your transcripts in the background, with a progress line. On a 1 GB history it took under 2 seconds.
  - After that it only reads what's new, and the index is cached between restarts.
  - It's stored only on this machine, in the extension's own storage.

![History search: past sessions below the current ones, with a match inside a subagent](media/screenshots/history-brand.png)

## For agents and scripts

The extension includes an MCP server and a command line, so an agent can read what the board shows. Ask Claude "is anything waiting on me?" or "find the session where I fixed the parser and give me its resume command".

**To connect:** run **Agent Sessions: Connect an Agent** from the Command Palette, then pick one of:

- **Add to Claude Code:** runs `claude mcp add agent-sessions -s user -- node "…/mcp.mjs"` for you and says whether it connected (or was already connected), so every Claude Code session can use it. If VS Code can't find `claude`, it runs the command in a terminal instead.
- **Copy MCP settings for another app:** an `mcpServers` entry for Claude Desktop, Cursor and other MCP clients.
- **Copy the command line:** for scripts, or to alias as `agent-sessions` in your shell.

**The five tools** (MCP name, then command line):

| Tool | Command | What it gives |
| --- | --- | --- |
| `agent_sessions_sessions_waiting` | `agent-sessions waiting` | Sessions waiting on you, and what each is waiting for |
| `agent_sessions_sessions_list` | `agent-sessions ls [--ended] [--state …]` | What's running: waiting, working, idle. Ended sessions with `--ended` |
| `agent_sessions_session_get` | `agent-sessions session get <id>` | One session, by id, the start of its id, or its title |
| `agent_sessions_resume_command` | `agent-sessions session resume <id>` | The command that resumes it. It runs nothing, and warns if the session is still running |
| `agent_sessions_history_search` | `agent-sessions search <words> [--in prompts\|replies\|all]` | Every past session, like the board's History search, including the other computers' folders. Leaves out the session asking (`--include-current` to keep it); a result from another computer names it, and resumes only there |

Add `--json` to any command for JSON.

**Alerts outside VS Code.** `agent-sessions watch` keeps running and tells you when a session has been waiting on you for 30 seconds, so a prompt you answer straight away never alerts. It shows a desktop notification (macOS, Windows, Linux) and can run your own command too, for a phone push or a chat message: the command gets the message on stdin and in `AGENT_SESSIONS_MESSAGE` (plus `_ID`, `_TITLE`, `_WAITING_FOR`, `_FOLDER`). One alert per wait.

```sh
agent-sessions watch                                   # desktop notification after 30 s
agent-sessions watch --after 60 --run 'curl -d @- ntfy.sh/your-topic'   # and a push to your phone
agent-sessions watch --test                            # send one alert now, to check it shows up
```

**Read-only.** None of the tools, and not `watch`, can start, stop, answer or change a session.

**Kept up to date.** The extension copies the server and command line into its own storage folder on each start, so the path you set up keeps working after updates. They need [Node.js](https://nodejs.org/) 20 or later, which Claude Code's npm install already brings; **Connect an Agent** warns you if it's missing. The command line keeps its own history index in your cache folder.

## Commands

| Command | What it does |
| --- | --- |
| **Agent Sessions: Open Dashboard** | Opens the dashboard in an editor tab, or brings it to the front |
| **Agent Sessions: Refresh Sessions** | Re-reads session files immediately |
| **Agent Sessions: Connect an Agent** | Lets Claude or a script read the board: adds the MCP server to Claude Code, or copies its settings or the command line |
| **Agent Sessions: Check for Updates** | Checks GitHub for a newer release and offers to install it |

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `agentSessions.appearance` | `brand` | `brand` is the Four Ounces look: warm ink, or warm paper with a light VS Code theme. `vscode` follows your color theme. |
| `agentSessions.endedWithinHours` | `24` | How far back to show ended sessions. `0` hides them. |
| `agentSessions.showStatusBar` | `true` | Show the working and waiting counts in the status bar |
| `agentSessions.historyResultThreshold` | `150` | History search: above this many matches (100–200), show the 25 best first, with a button to show all |
| `agentSessions.historySearchIn` | `all` | History search: `all` (titles, prompts, Claude's replies, tool calls), `replies` (no tool calls) or `prompts` (titles and prompts only) |
| `agentSessions.historyFolders` | `[]` | History search: more folders of sessions to search, e.g. `[{ "path": "/path/to/PC/projects", "machine": "Windows PC" }]`. The agent tools search them too |
| `agentSessions.checkForUpdates` | `true` | Check GitHub for a newer release about once a day and offer to install it |

![The Four Ounces look with a light VS Code theme](media/screenshots/kanban-brand-light.png)

![Following the VS Code theme](media/screenshots/kanban-vscode.png)

## How it works

Claude Code keeps a small status file for each running session (`~/.claude/sessions/`) and a transcript for every session (`~/.claude/projects/`). The dashboard watches those files and turns each session into a card:

- **Title:** the session's own title.
- **Last prompt.**
- **Folder.**
- **Where it runs:** VS Code, Terminal or Background.
- **Last activity:** how long ago.

If you've set `CLAUDE_CONFIG_DIR`, the dashboard reads that folder instead of `~/.claude`.

To match sessions to running programs, it also looks up process information, read-only:

- **Which terminal a CLI session runs in:** the session's parent processes, so a click can bring that terminal to the front. On Windows it asks PowerShell (`Get-CimInstance Win32_Process`); on macOS and Linux it runs `ps`.
- **Windows only, whether a session is still running:** Windows reuses process IDs, so the dashboard asks PowerShell when each process started and compares that with the start time Claude Code recorded.

## Requirements

- VS Code 1.94 or newer.
- Claude Code on the same machine.
- Windows or macOS. Tested on both.
- For the MCP server and command line only: Node.js 20 or newer.

## Known limitations

- **The status files aren't an official API.** Claude Code's session status files are internal and undocumented, so a Claude Code update could change them. The dashboard reads them defensively: a status it doesn't recognise shows as Idle.
- **Sessions in other windows or terminals.** The dashboard can't switch to another VS Code window or a terminal. It tells you where the session is running instead.
- **Claude Code only, for now.** Other agents can be added as sources; see [DEVELOPMENT.md](DEVELOPMENT.md).

## Release notes and roadmap

- **Releases:** every version, with its `.vsix` and notes, is on the [Releases page](https://github.com/kratner/agent-sessions-dashboard/releases).
- **What changed:** see [CHANGELOG.md](CHANGELOG.md).
- **What's next:** see [ROADMAP.md](ROADMAP.md).

## Credits

A **Four Ounces** tool: the icon, colors and type come from the Four Ounces brand kit.

## Support

Agent Sessions Dashboard is free. If it saves you time, you can [support it on Ko-fi](https://ko-fi.com/fourounces).

## License

[MIT](LICENSE) © 2026 Four Ounces. The bundled fonts, Inter and Archivo Black, are under the SIL Open Font License; see `licenses/`.

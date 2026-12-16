// Finds board tabs by what VS Code's tab list says about them. No `vscode` import, so it can be tested.

interface TabLike {
  readonly isActive: boolean;
  readonly input: unknown;
}

/** VS Code puts its own prefix on a webview tab's type ("mainThreadWebview-agentSessions.dashboard"). */
export function isBoardTab(tab: TabLike, viewType: string): boolean {
  const type = (tab.input as { viewType?: unknown } | undefined)?.viewType;
  return typeof type === 'string' && (type === viewType || type.endsWith(`-${viewType}`));
}

/** The board tab that is in view in some editor group, if any. Orphaned if no panel is attached. */
export function orphanedBoard<T extends TabLike>(groups: readonly { readonly tabs: readonly T[] }[], viewType: string): T | undefined {
  for (const group of groups) {
    const tab = group.tabs.find((t) => t.isActive && isBoardTab(t, viewType));
    if (tab) return tab;
  }
  return undefined;
}

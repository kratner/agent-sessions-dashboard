import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { isBoardTab, orphanedBoard } from '../src/orphanedBoard';

const VIEW = 'agentSessions.dashboard';
const tab = (viewType: string | undefined, isActive = false) => ({ isActive, input: viewType === undefined ? { uri: 'file:///a.txt' } : { viewType } });

test('recognizes the board tab with and without the prefix VS Code adds', () => {
  assert.equal(isBoardTab(tab('mainThreadWebview-agentSessions.dashboard'), VIEW), true);
  assert.equal(isBoardTab(tab(VIEW), VIEW), true);
  assert.equal(isBoardTab(tab('mainThreadWebview-claudeVSCodePanel'), VIEW), false);
  assert.equal(isBoardTab(tab(undefined), VIEW), false);
  assert.equal(isBoardTab({ isActive: true, input: undefined }, VIEW), false);
});

test('only a board tab in view counts; a hidden one is left alone until it is shown', () => {
  const hidden = tab('mainThreadWebview-agentSessions.dashboard');
  const shown = tab('mainThreadWebview-agentSessions.dashboard', true);
  assert.equal(orphanedBoard([{ tabs: [tab(undefined, true), hidden] }], VIEW), undefined);
  assert.equal(orphanedBoard([{ tabs: [tab(undefined, true)] }, { tabs: [shown] }], VIEW), shown);
});

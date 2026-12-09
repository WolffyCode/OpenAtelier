import { describe, expect, test } from 'vitest';
import { agentIn, HOST, project, treeData } from './test-agents.ts';
import { archivedRowsOf, visibleRowsOf } from './tree-archived.ts';
import {
  isNavigable,
  neighborKey,
  rowKeyCommand,
  selectingKeyCommand,
  stepKey,
} from './tree-navigation.ts';
import {
  projectKeyOf,
  SECTION_KEYS,
  treeRowsOf,
  type TreeRow,
  type TreeView,
} from './tree-rows.ts';

const REPO = project('repo');

function rowsOf(overrides: Partial<TreeView> = {}): TreeRow[] {
  const view: TreeView = {
    projects: [REPO],
    collapsedKeys: [],
    expandedKeys: [],
    pinnedKeys: [],
    selectedKey: null,
    ...overrides,
  };
  return treeRowsOf(view, treeData([agentIn('repo', { title: '修登录', status: 'running' })]));
}

function rowOfKind(rows: readonly TreeRow[], kind: TreeRow['kind']): TreeRow {
  const row = rows.find((each) => each.kind === kind);
  if (row === undefined) {
    throw new Error(`列表里没有 ${kind}`);
  }
  return row;
}

describe('键盘在列表上走', () => {
  test('↑↓ 一行一行走，到头停住，跳过「暂无项目」「暂无对话」；没选中时 ↓ 从头、↑ 从尾开始', () => {
    const rows = rowsOf();
    const keys = rows.filter((row) => row.kind !== 'empty').map((row) => row.key);
    expect(neighborKey(rows, null, 'next')).toBe(keys[0]);
    expect(neighborKey(rows, null, 'previous')).toBe(SECTION_KEYS.chats);
    expect(neighborKey(rows, keys[1] ?? null, 'next')).toBe(keys[2]);
    expect(neighborKey(rows, SECTION_KEYS.chats, 'next')).toBe(SECTION_KEYS.chats);
    expect(neighborKey(rows, SECTION_KEYS.projects, 'previous')).toBe(SECTION_KEYS.projects);
    expect(keys).not.toContain(`empty/${SECTION_KEYS.chats}`);
  });

  test('选中的那一行不在了，当作没选中', () => {
    expect(stepKey(['a', 'b'], '不在了', 'next')).toBe('a');
    expect(stepKey([], null, 'next')).toBeNull();
  });
});

describe('行上的键对应的命令', () => {
  test('→ 展开收起的项目；展开着的走到第一个对话；对话上没有意思', () => {
    const collapsedRows = rowsOf({ collapsedKeys: [projectKeyOf(REPO)] });
    expect(rowKeyCommand(rowOfKind(collapsedRows, 'project'), 'expand', collapsedRows)).toEqual({
      command: 'setCollapsed',
      input: { key: projectKeyOf(REPO), isCollapsed: false },
    });
    const rows = rowsOf();
    const conversation = rowOfKind(rows, 'conversation');
    expect(rowKeyCommand(rowOfKind(rows, 'project'), 'expand', rows)).toEqual({
      command: 'select',
      input: { key: conversation.key },
    });
    expect(rowKeyCommand(conversation, 'expand', rows)).toBeUndefined();
  });

  test('← 收起展开着的项目、分区；对话上走到它所在的项目', () => {
    const rows = rowsOf();
    expect(rowKeyCommand(rowOfKind(rows, 'project'), 'collapse', rows)).toEqual({
      command: 'setCollapsed',
      input: { key: projectKeyOf(REPO), isCollapsed: true },
    });
    expect(rowKeyCommand(rowOfKind(rows, 'conversation'), 'collapse', rows)).toEqual({
      command: 'select',
      input: { key: projectKeyOf(REPO) },
    });
  });

  test('↩ 打开对话、展开收起项目；⇧↩ 只对对话有意思，新开一张卡；⌘. 只对在跑的对话有意思', () => {
    const rows = rowsOf();
    const conversation = rowOfKind(rows, 'conversation');
    if (conversation.kind !== 'conversation') {
      throw new Error('不是对话');
    }
    const ref = { hostId: HOST, agentId: conversation.agentId };
    expect(rowKeyCommand(conversation, 'open', rows)).toEqual({
      command: 'openConversation',
      input: ref,
    });
    expect(rowKeyCommand(conversation, 'openInNewCard', rows)).toEqual({
      command: 'openConversation',
      input: { ...ref, placement: 'new-card' },
    });
    expect(rowKeyCommand(conversation, 'stop', rows)).toEqual({
      command: 'stopConversation',
      input: ref,
    });
    expect(rowKeyCommand(rowOfKind(rows, 'project'), 'open', rows)).toEqual({
      command: 'setCollapsed',
      input: { key: projectKeyOf(REPO), isCollapsed: true },
    });
    expect(rowKeyCommand(rowOfKind(rows, 'project'), 'openInNewCard', rows)).toBeUndefined();
    expect(rowKeyCommand(rowOfKind(rows, 'project'), 'stop', rows)).toBeUndefined();
  });

  test('↩ 在列表最底下的「已归档 N」上进已归档视图（需求 0168）', () => {
    const archived = agentIn('repo', { archivedAt: '2026-12-05T11:00:00.000Z' });
    const view = { projects: [REPO], collapsedKeys: [], pinnedKeys: [], selectedKey: null };
    const rows = visibleRowsOf(
      { ...view, expandedKeys: [], archivedView: null },
      treeData([archived]),
    );
    const entry = rowOfKind(rows, 'archivedEntry');
    expect(isNavigable(entry)).toBe(true);
    expect(rowKeyCommand(entry, 'open', rows)).toEqual({
      command: 'openArchived',
      input: { scope: null },
    });
  });

  test('↩ 在「显示更多」「收起」上就是点它；在「暂无项目」「暂无对话」上没有意思', () => {
    const many = Array.from({ length: 7 }, () => agentIn('repo'));
    const view = { projects: [REPO], collapsedKeys: [], pinnedKeys: [], selectedKey: null };
    const rows = treeRowsOf({ ...view, expandedKeys: [] }, treeData(many));
    expect(rowKeyCommand(rowOfKind(rows, 'showMore'), 'open', rows)).toEqual({
      command: 'setExpanded',
      input: { key: projectKeyOf(REPO), isExpanded: true },
    });
    const expandedRows = treeRowsOf(
      { ...view, expandedKeys: [projectKeyOf(REPO)] },
      treeData(many),
    );
    expect(rowKeyCommand(rowOfKind(expandedRows, 'showLess'), 'open', expandedRows)).toEqual({
      command: 'setExpanded',
      input: { key: projectKeyOf(REPO), isExpanded: false },
    });
    expect(rowKeyCommand(rowOfKind(rows, 'empty'), 'open', rows)).toBeUndefined();
  });

  test('已归档视图：↩ 在归档的对话上打开、在「加载更多」上再列；↑↓ 跳过组名', () => {
    const view = {
      projects: [REPO],
      collapsedKeys: [],
      expandedKeys: [],
      pinnedKeys: [],
      selectedKey: null,
    };
    const archived = Array.from({ length: 13 }, (_unused, index) =>
      agentIn('repo', { archivedAt: `2026-12-05T11:${String(index).padStart(2, '0')}:00Z` }),
    );
    const rows = archivedRowsOf(view, treeData(archived), { scope: null, shownCount: 12 });
    const first = rowOfKind(rows, 'archived');
    expect(neighborKey(rows, null, 'next')).toBe(first.key);
    expect(rowKeyCommand(first, 'open', rows)).toMatchObject({
      command: 'openConversation',
      input: { hostId: HOST },
    });
    expect(rowKeyCommand(first, 'archive', rows)).toBeUndefined();
    expect(rowKeyCommand(rowOfKind(rows, 'loadMore'), 'open', rows)).toEqual({
      command: 'showMoreArchived',
      input: {},
    });
  });
});

describe('选择模式里的键', () => {
  test('↩ 在对话上是选上或去掉，⌘⌫ 归档选上的；在新的 agent对话框中打开、停止不做事；↑↓、←→ 照常', () => {
    const rows = rowsOf();
    const conversation = rowOfKind(rows, 'conversation');
    expect(selectingKeyCommand(conversation, 'open', rows)).toEqual({
      command: 'pressInSelection',
      input: { key: conversation.key, isRange: false },
    });
    expect(selectingKeyCommand(conversation, 'archive', rows)).toEqual({
      command: 'archiveSelected',
      input: {},
    });
    expect(selectingKeyCommand(conversation, 'openInNewCard', rows)).toBeUndefined();
    expect(selectingKeyCommand(conversation, 'stop', rows)).toBeUndefined();
    expect(selectingKeyCommand(conversation, 'next', rows)).toEqual(
      rowKeyCommand(conversation, 'next', rows),
    );
    const projectRow = rowOfKind(rows, 'project');
    expect(selectingKeyCommand(projectRow, 'open', rows)).toEqual(
      rowKeyCommand(projectRow, 'open', rows),
    );
  });
});

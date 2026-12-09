import type { AgentId, HostId, OpenPlacement, WorkspaceId } from '@openatelier/sdk';
import type { ROW_KEYS } from './tree-keys.ts';
import type { TreeRow } from './tree-rows.ts';

/** 一个目录：哪台 host 上的哪个。 */
interface WorkspaceRef {
  readonly hostId: HostId;
  readonly workspaceId: WorkspaceId;
}

/** 行上一个键、或者菜单里一项要调的树模型命令。 */
export type TreeCommandCall =
  | { readonly command: 'select' | 'startSelection'; readonly input: { readonly key: string } }
  | {
      readonly command: 'setCollapsed';
      readonly input: { readonly key: string; readonly isCollapsed: boolean };
    }
  | {
      readonly command: 'moveSelection';
      readonly input: { readonly direction: 'previous' | 'next' };
    }
  | {
      readonly command: 'setExpanded';
      readonly input: { readonly key: string; readonly isExpanded: boolean };
    }
  | {
      readonly command: 'openConversation';
      readonly input: {
        readonly hostId: HostId;
        readonly agentId: AgentId;
        readonly placement?: OpenPlacement;
      };
    }
  | {
      readonly command:
        | 'stopConversation'
        | 'startRename'
        | 'archiveConversation'
        | 'unarchiveConversation'
        | 'markRead'
        | 'markUnread'
        | 'forkConversation';
      readonly input: { readonly hostId: HostId; readonly agentId: AgentId };
    }
  /** 导出为 Markdown（需求 0160）：文件里的字要定成一种语言，模型拿不到当前语言，派的时候由视图带上 `locale`。 */
  | {
      readonly command: 'exportMarkdown';
      readonly input: { readonly hostId: HostId; readonly agentId: AgentId };
    }
  | {
      readonly command: 'setPinned';
      readonly input: {
        readonly hostId: HostId;
        readonly agentId: AgentId;
        readonly isPinned: boolean;
      };
    }
  | {
      readonly command: 'revealFolder';
      readonly input: { readonly hostId: HostId; readonly path: string };
    }
  | { readonly command: 'openArchived'; readonly input: { readonly scope: string | null } }
  | { readonly command: 'removeProject' | 'markProjectRead'; readonly input: WorkspaceRef }
  | { readonly command: 'newConversation'; readonly input: WorkspaceRef | Record<string, never> }
  | {
      readonly command:
        | 'addProject'
        | 'retryConnection'
        | 'showMoreArchived'
        | 'unpinAll'
        | 'archiveSelected'
        | 'exitSelection';
      readonly input: Record<string, never>;
    }
  | {
      readonly command: 'pressInSelection';
      readonly input: { readonly key: string; readonly isRange: boolean };
    }
  | { readonly command: 'setProjectsCollapsed'; readonly input: { readonly isCollapsed: boolean } };

/** 焦点在行上时视图自己认的键对应的动作，见 `ROW_KEYS`。 */
export type RowKeyAction = keyof typeof ROW_KEYS;

/** 作用在选中那一行上、调树模型命令的快捷键（需求 0045），见 `TREE_SHORTCUT_KEYS`；打开菜单那条由视图做。 */
export type RowShortcutAction = 'openInNewCard' | 'stop' | 'archive';

/** 键盘能走到的行：「暂时为空」、已归档视图里的组名只是提示，跳过。 */
export function isNavigable(row: TreeRow): boolean {
  return row.kind !== 'empty' && row.kind !== 'archivedGroup';
}

/**
 * ↑↓ 在一串 key 里从 `currentKey` 走到上一个、下一个，到头就停在头上。还没有选中、或者选中的那个不在了，
 * ↓ 从第一个开始，↑ 从最后一个开始。
 */
export function stepKey(
  keys: readonly string[],
  currentKey: string | null,
  direction: 'previous' | 'next',
): string | null {
  const index = currentKey === null ? -1 : keys.indexOf(currentKey);
  if (index < 0) {
    return (direction === 'next' ? keys[0] : keys.at(-1)) ?? null;
  }
  const step = direction === 'next' ? 1 : -1;
  const nextIndex = Math.min(Math.max(index + step, 0), keys.length - 1);
  return keys[nextIndex] ?? null;
}

/** ↑↓ 在列表上走：跳过「暂时为空」，见 {@link stepKey}。 */
export function neighborKey(
  rows: readonly TreeRow[],
  currentKey: string | null,
  direction: 'previous' | 'next',
): string | null {
  const keys = rows.filter(isNavigable).map((row) => row.key);
  return stepKey(keys, currentKey, direction);
}

// 「置顶」一组不能收起
function isFoldable(
  row: TreeRow,
): row is Extract<TreeRow, { readonly kind: 'section' | 'project' }> {
  const isPinnedSection = row.kind === 'section' && row.section === 'pinned';
  return (row.kind === 'section' || row.kind === 'project') && !isPinnedSection;
}

// → 在收起的项目、分区上展开；已经展开的走到它下面第一行
function expandCommand(row: TreeRow, rows: readonly TreeRow[]): TreeCommandCall | undefined {
  if (!isFoldable(row)) {
    return undefined;
  }
  if (row.isCollapsed) {
    return { command: 'setCollapsed', input: { key: row.key, isCollapsed: false } };
  }
  const firstChild = rows.find((each) => 'parentKey' in each && each.parentKey === row.key);
  if (firstChild === undefined || !isNavigable(firstChild)) {
    return undefined;
  }
  return { command: 'select', input: { key: firstChild.key } };
}

// ← 在展开的项目、分区上收起；别的行走到它所在的项目或分区
function collapseCommand(row: TreeRow): TreeCommandCall | undefined {
  if (isFoldable(row) && !row.isCollapsed) {
    return { command: 'setCollapsed', input: { key: row.key, isCollapsed: true } };
  }
  if ('parentKey' in row) {
    return { command: 'select', input: { key: row.parentKey } };
  }
  return undefined;
}

// ↩ 打开对话（归档了的也一样）；在项目、分区上展开或收起；在「显示更多」「收起」「加载更多」上就是点它
function openCommand(row: TreeRow): TreeCommandCall | undefined {
  if (row.kind === 'conversation' || row.kind === 'archived') {
    return { command: 'openConversation', input: { hostId: row.hostId, agentId: row.agentId } };
  }
  if (isFoldable(row)) {
    return { command: 'setCollapsed', input: { key: row.key, isCollapsed: !row.isCollapsed } };
  }
  if (row.kind === 'showMore' || row.kind === 'showLess') {
    const isExpanded = row.kind === 'showMore';
    return { command: 'setExpanded', input: { key: row.parentKey, isExpanded } };
  }
  return row.kind === 'loadMore' ? { command: 'showMoreArchived', input: {} } : undefined;
}

// ⇧↩ 在新的 agent对话框中打开，只对对话有意思
function openInNewCardCommand(row: TreeRow): TreeCommandCall | undefined {
  if (row.kind !== 'conversation') {
    return undefined;
  }
  const input = { hostId: row.hostId, agentId: row.agentId, placement: 'new-card' } as const;
  return { command: 'openConversation', input };
}

function stopCommand(row: TreeRow): TreeCommandCall | undefined {
  if (row.kind !== 'conversation' || row.state !== 'running') {
    return undefined;
  }
  return { command: 'stopConversation', input: { hostId: row.hostId, agentId: row.agentId } };
}

/**
 * 焦点在 `row` 上按了 `action`，要调哪条树模型命令；这一行上这个键没有意思时为 `undefined`。
 * 返回键不在这里：返回看视图在不在已归档视图里。
 */
export function rowKeyCommand(
  row: TreeRow,
  action: Exclude<RowKeyAction, 'back'> | RowShortcutAction,
  rows: readonly TreeRow[],
): TreeCommandCall | undefined {
  if (action === 'previous' || action === 'next') {
    return { command: 'moveSelection', input: { direction: action } };
  }
  if (action === 'expand') {
    return expandCommand(row, rows);
  }
  if (action === 'collapse') {
    return collapseCommand(row);
  }
  if (action === 'open') {
    return openCommand(row);
  }
  if (action === 'openInNewCard') {
    return openInNewCardCommand(row);
  }
  if (action === 'archive') {
    return row.kind === 'conversation'
      ? { command: 'archiveConversation', input: { hostId: row.hostId, agentId: row.agentId } }
      : undefined;
  }
  return stopCommand(row);
}

/**
 * 选择模式里焦点在 `row` 上按了 `action`（需求 0088）：对话上 ↩ 是选上或去掉，归档的快捷键归档选上的；
 * 在新的 agent对话框中打开、停止不做事；走动、展开收起照常，见 {@link rowKeyCommand}。
 */
export function selectingKeyCommand(
  row: TreeRow,
  action: Exclude<RowKeyAction, 'back'> | RowShortcutAction,
  rows: readonly TreeRow[],
): TreeCommandCall | undefined {
  if (action === 'archive') {
    return { command: 'archiveSelected', input: {} };
  }
  if (action === 'openInNewCard' || action === 'stop') {
    return undefined;
  }
  if (action === 'open' && row.kind === 'conversation') {
    return { command: 'pressInSelection', input: { key: row.key, isRange: false } };
  }
  return rowKeyCommand(row, action, rows);
}

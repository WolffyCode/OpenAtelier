import { createClientRoot, PluginMarketService } from '@openatelier/client-core';
import { createTestLocalHost } from '@openatelier/client-core/testing';
import type { ConfirmCard, PluginList, PluginListChanges } from '@openatelier/protocol';
import { expect, vi } from 'vitest';
import type { CatalogedShortcut, ShortcutCatalog, ShortcutGroup } from '@openatelier/sdk';

// 只给这个插件自己的模型测试用

/** 能换内容的快捷键清单：`change` 跟装上、卸掉插件一样。 */
export function fakeCatalog(initial: readonly ShortcutGroup[]) {
  let groups = initial;
  const listeners = new Set<() => void>();
  const catalog: ShortcutCatalog = {
    list: () => groups,
    // 设置的模型只读清单，不登记
    register: () => {
      throw new Error('设置的模型测试不登记全局快捷键');
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const change = (next: readonly ShortcutGroup[]): void => {
    groups = next;
    listeners.forEach((listener) => listener());
  };
  return { catalog, change, listenerCount: () => listeners.size };
}

/** 测试用的快捷键，照真实的声明写：外壳的按它声明的层，agent对话树的在内容层，文件选择器的在弹层层。 */
export const SAMPLE_SHORTCUTS = {
  searchSettings: {
    id: 'shell:searchSettings',
    title: '在设置里搜索',
    keys: ['Meta+F'],
    layer: 'global',
  },
  newCardRight: {
    id: 'shell:newCardRight',
    title: '在右边插一张卡',
    keys: ['Meta+D'],
    layer: 'global',
  },
  nextCard: { id: 'shell:nextCard', title: '下一张卡', keys: ['Meta+]'], layer: 'global' },
  closeTab: { id: 'shell:closeTab', title: '关页签', keys: ['Meta+W'], layer: 'card' },
  toggleFullScreen: {
    id: 'shell:toggleFullScreen',
    title: '全屏',
    keys: ['Meta+Enter', 'Meta+Ctrl+F'],
    layer: 'global',
  },
  treeSearch: {
    id: 'openatelier.agent-tree/tree:search',
    title: '搜索',
    keys: ['Mod+F'],
    layer: 'content',
  },
  treeArchive: {
    id: 'openatelier.agent-tree/tree:archive',
    title: '归档',
    keys: ['Mod+Backspace'],
    layer: 'content',
  },
  boardSearch: {
    id: 'alice.req-board/board:search',
    title: '搜索',
    keys: ['Mod+F'],
    layer: 'content',
  },
} as const satisfies Record<string, CatalogedShortcut>;

/** 外壳那一处，放这几条。 */
export function shellGroupOf(shortcuts: readonly CatalogedShortcut[]): ShortcutGroup {
  return { owner: 'shell', title: '外壳', source: 'shell', shortcuts };
}

/** agent对话树那一处（组件），放这几条。 */
export function treeGroupOf(shortcuts: readonly CatalogedShortcut[]): ShortcutGroup {
  return {
    owner: 'openatelier.agent-tree/tree',
    title: 'agent对话树',
    source: 'component',
    shortcuts,
  };
}

/** 另一个组件（看板）那一处，放这几条：测两个组件用同一个键互不相干。 */
export function boardGroupOf(shortcuts: readonly CatalogedShortcut[]): ShortcutGroup {
  return {
    owner: 'alice.req-board/board',
    title: '看板',
    source: 'component',
    shortcuts,
  };
}

const LIST_TOPIC = 'openatelier.shell/plugins.list';
const CARDS_TOPIC = 'openatelier.shell/plugins.confirmCards';
const TOPIC_EPOCH = 'boot-test';

/**
 * 连着假本机 host 的真插件市场服务（「插件」页签的模型、视图测试用）：开场推 `list`、`confirmCards` 两份，`pushList` 再推一份
 * 列表增量；`peer` 是假 host 那一头，看页签调了什么方法、回它。
 */
export async function connectedPluginMarket(
  list: PluginList,
  cards: readonly ConfirmCard[] = [],
  options: { readonly isUserGesture?: () => boolean } = {},
) {
  const root = createClientRoot();
  const local = createTestLocalHost({ root });
  const market = new PluginMarketService(root, {
    isUserGesture: options.isUserGesture ?? (() => true),
  });
  await vi.waitFor(() => {
    expect(local.peer.subscriptions(CARDS_TOPIC)).toHaveLength(1);
  });
  local.peer.open(LIST_TOPIC, { data: list, epoch: TOPIC_EPOCH, seq: 0 });
  local.peer.open(CARDS_TOPIC, { data: cards, epoch: TOPIC_EPOCH, seq: 0 });
  let seq = 0;
  const pushList = (changes: PluginListChanges): void => {
    local.peer.event(LIST_TOPIC, { data: changes, epoch: TOPIC_EPOCH, prevSeq: seq, seq: seq + 1 });
    seq += 1;
  };
  return { market, hosts: local.hosts, peer: local.peer, pushList };
}

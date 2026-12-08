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
  pickerSearch: {
    id: 'openatelier.file-picker/picker:search',
    title: '搜索',
    keys: ['Mod+F'],
    layer: 'popup',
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

/** 文件选择器那一处（弹层），放这几条。 */
export function pickerGroupOf(shortcuts: readonly CatalogedShortcut[]): ShortcutGroup {
  return {
    owner: 'openatelier.file-picker/picker',
    title: '文件选择器',
    source: 'overlay',
    shortcuts,
  };
}

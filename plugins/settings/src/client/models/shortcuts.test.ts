import type {
  JsonValue,
  KeyboardSettings,
  OpenRequest,
  OpenService,
  ShortcutCatalog,
  ShortcutGroup,
} from '@openatelier/sdk';
import { createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import {
  keyLabelsOf,
  SHORTCUT_GROUP_KIND,
  shortcutGroupModel,
  shortcutOwnersModel,
  shortcutSearchItems,
} from './shortcuts.ts';

const MAC: KeyboardSettings = { platform: 'mac', overrides: {} };
const shell: ShortcutGroup = {
  owner: 'shell',
  title: '外壳',
  source: 'shell',
  shortcuts: [
    { id: 'shell:closeTab', title: '关页签', keys: ['Meta+W'] },
    { id: 'shell:toggleFullScreen', title: '全屏', keys: ['Meta+Enter', 'Meta+Ctrl+F'] },
  ],
};
const tree: ShortcutGroup = {
  owner: 'openatelier.agents/tree',
  title: '对话树',
  source: 'component',
  shortcuts: [{ id: 'openatelier.agents/tree:search', title: '搜索', keys: ['Mod+F'] }],
};

/** 能换内容的快捷键清单。 */
function fakeCatalog(initial: readonly ShortcutGroup[]) {
  let groups = initial;
  const listeners = new Set<() => void>();
  const catalog: ShortcutCatalog = {
    list: () => groups,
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

function recordingOpen() {
  const requests: OpenRequest[] = [];
  const open: OpenService = {
    request: (request) => {
      requests.push(request);
      return Promise.resolve({ status: 'rejected', reason: 'no-acceptor' });
    },
    locate: () => [],
    focus: () => Promise.resolve({ status: 'rejected', reason: 'not-found' }),
  };
  return { open, requests };
}

function reveal(hints: JsonValue) {
  return { target: { owner: 'shell' }, hints };
}

describe('「快捷键」左边按所属分的列表（需求 0048）', () => {
  test('列出清单里的每一处，装上、卸掉插件时跟着变；卡收掉就不再听', async () => {
    const { catalog, change, listenerCount } = fakeCatalog([shell]);
    const model = await createTestModel(shortcutOwnersModel, {}, { shortcuts: catalog });
    expect(model.getState().groups).toEqual([shell]);
    change([shell, tree]);
    expect(model.getState().groups).toEqual([shell, tree]);
    await model.dispose();
    expect(listenerCount()).toBe(0);
  });

  test('点一处：在右边打开它', async () => {
    const { open, requests } = recordingOpen();
    const { catalog } = fakeCatalog([shell, tree]);
    const model = await createTestModel(shortcutOwnersModel, {}, { shortcuts: catalog, open });
    await model.dispatch('open', { owner: tree.owner });
    expect(requests).toEqual([{ kind: SHORTCUT_GROUP_KIND, target: { owner: tree.owner } }]);
  });
});

describe('一处的全部快捷键', () => {
  test('照清单列；这一处跟着插件卸掉了就是空的，装回来又有', async () => {
    const { catalog, change } = fakeCatalog([shell, tree]);
    const model = await createTestModel(
      shortcutGroupModel,
      { owner: tree.owner },
      { shortcuts: catalog },
    );
    expect(model.getState()).toMatchObject({ owner: tree.owner, group: tree });
    change([shell]);
    expect(model.getState().group).toBeNull();
    change([shell, tree]);
    expect(model.getState().group).toEqual(tree);
    expect(shortcutGroupModel.identity?.(model.getState())).toEqual({ owner: tree.owner });
  });

  test('打开到某一条：记下要露出哪一行', async () => {
    const { catalog } = fakeCatalog([shell]);
    const model = await createTestModel(
      shortcutGroupModel,
      { owner: 'shell' },
      { shortcuts: catalog },
    );
    await model.dispatch('reveal', reveal({ row: 'shell:closeTab' }));
    expect(model.getState().revealed).toEqual({ row: 'shell:closeTab', count: 1 });
    await model.dispatch('reveal', reveal(null));
    expect(model.getState().revealed).toEqual({ row: 'shell:closeTab', count: 1 });
  });
});

describe('键怎么写、怎么搜', () => {
  test('写生效的键：照当前系统的写法，覆盖表改了就是改后的，设成「不用」是空的', () => {
    const [closeTab, fullScreen] = shell.shortcuts;
    const [search] = tree.shortcuts;
    if (closeTab === undefined || fullScreen === undefined || search === undefined) {
      throw new Error('样例少了');
    }
    expect(keyLabelsOf(fullScreen, MAC)).toEqual(['⌘↩', '⌃⌘F']);
    expect(keyLabelsOf(search, { platform: 'other', overrides: {} })).toEqual(['Ctrl+F']);
    const overrides = { 'shell:closeTab': ['Meta+J'], 'shell:toggleFullScreen': [] };
    expect(keyLabelsOf(closeTab, { platform: 'mac', overrides })).toEqual(['⌘J']);
    expect(keyLabelsOf(fullScreen, { platform: 'mac', overrides })).toEqual([]);
  });

  test('每条都搜得到：写着在哪一处、什么键，点了开到那一处、露出那一行', () => {
    expect(shortcutSearchItems([shell, tree], MAC)).toEqual([
      {
        title: '关页签',
        under: '外壳',
        detail: '⌘W',
        path: [{ kind: SHORTCUT_GROUP_KIND, target: { owner: 'shell' } }],
        hints: { row: 'shell:closeTab' },
      },
      {
        title: '全屏',
        under: '外壳',
        detail: '⌘↩ ⌃⌘F',
        path: [{ kind: SHORTCUT_GROUP_KIND, target: { owner: 'shell' } }],
        hints: { row: 'shell:toggleFullScreen' },
      },
      {
        title: '搜索',
        under: '对话树',
        detail: '⌘F',
        path: [{ kind: SHORTCUT_GROUP_KIND, target: { owner: tree.owner } }],
        hints: { row: 'openatelier.agents/tree:search' },
      },
    ]);
  });
});

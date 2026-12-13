import type { ConfigProblem, KeyboardSettings } from '@openatelier/sdk';
import { createMemoryConfig, createRecordingOpen, createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import {
  createShortcutGroupModel,
  keyLabelsOf,
  SHORTCUT_GROUP_KIND,
  shortcutOwnersModelOf,
  shortcutSearchItems,
} from './shortcuts.ts';
import { fakeCatalog, SAMPLE_SHORTCUTS, shellGroupOf, treeGroupOf } from './testing.ts';

const MAC: KeyboardSettings = { platform: 'mac', overrides: {} };
const shell = shellGroupOf([SAMPLE_SHORTCUTS.closeTab, SAMPLE_SHORTCUTS.toggleFullScreen]);
const tree = treeGroupOf([SAMPLE_SHORTCUTS.treeSearch]);

describe('「快捷键」左边按所属分的列表（需求 0048）', () => {
  test('列出清单里的每一处，装上、卸掉插件时跟着变；卡收掉就不再听', async () => {
    const { catalog, change, listenerCount } = fakeCatalog([shell]);
    const model = await createTestModel(shortcutOwnersModelOf(catalog), {}, {});
    expect(model.getState().groups).toEqual([shell]);
    change([shell, tree]);
    expect(model.getState().groups).toEqual([shell, tree]);
    await model.dispose();
    expect(listenerCount()).toBe(0);
  });

  test('点一处：在右边打开它；点速查里的一条：打开它那一处，那一条亮一下（需求 0081）', async () => {
    const { open, requests } = createRecordingOpen();
    const { catalog } = fakeCatalog([shell, tree]);
    const model = await createTestModel(shortcutOwnersModelOf(catalog), {}, { open });
    await model.dispatch('open', { owner: tree.owner });
    await model.dispatch('open', { owner: 'shell', row: 'shell:closeTab' });
    expect(requests).toEqual([
      { kind: SHORTCUT_GROUP_KIND, target: { owner: tree.owner } },
      { kind: SHORTCUT_GROUP_KIND, target: { owner: 'shell' }, hints: { row: 'shell:closeTab' } },
    ]);
  });
});

async function setupGroup(owner: string) {
  const { catalog, change } = fakeCatalog([shell, tree]);
  const config = createMemoryConfig();
  const { open, requests } = createRecordingOpen();
  const model = await createTestModel(
    createShortcutGroupModel('mac', catalog),
    { owner },
    { config, open },
  );
  return { model, config, requests, change };
}

describe('一处的全部快捷键', () => {
  test('照清单列；这一处跟着插件卸掉了就是空的，装回来又有', async () => {
    const { model, change } = await setupGroup(tree.owner);
    expect(model.getState()).toMatchObject({ owner: tree.owner, group: tree });
    change([shell]);
    expect(model.getState().group).toBeNull();
    change([shell, tree]);
    expect(model.getState().group).toEqual(tree);
    expect(
      createShortcutGroupModel('mac', fakeCatalog([]).catalog).identity?.(model.getState()),
    ).toEqual({
      owner: tree.owner,
    });
  });

  test('打开到某一条：那一条亮一下，同一条再来一次再亮；改键在表里展开，不往下开一层（需求 0081）', async () => {
    const { model, requests } = await setupGroup('shell');
    const hints = { row: 'shell:closeTab' };
    await model.dispatch('reveal', { target: { owner: 'shell' }, hints });
    await model.dispatch('reveal', { target: { owner: 'shell' }, hints });
    expect(model.getState().revealed).toEqual({ row: 'shell:closeTab', count: 2 });
    await model.dispatch('edit', { id: 'shell:closeTab' });
    expect(model.getState().editing).toMatchObject({ id: 'shell:closeTab' });
    expect(requests).toEqual([]);
  });

  test('存改过的键的文件里有写错的地方：说得出来，改好了就没了', async () => {
    const { model, config } = await setupGroup('shell');
    const problem: ConfigProblem = {
      kind: 'syntax',
      file: '/data/config/keybindings.json',
      path: [],
      position: { line: 3, column: 1 },
    };
    expect(model.getState().problems).toEqual([]);
    config.setProblems('keybindings', [problem]);
    expect(model.getState().problems).toEqual([problem]);
    config.setProblems('keybindings', []);
    expect(model.getState().problems).toEqual([]);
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

  test('每条都搜得到：写着在哪一处、什么键，点了开到它那一处、那一条亮一下（需求 0081）', () => {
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
        under: 'agent对话树',
        detail: '⌘F',
        path: [{ kind: SHORTCUT_GROUP_KIND, target: { owner: tree.owner } }],
        hints: { row: 'openatelier.agent-tree/tree:search' },
      },
    ]);
  });
});

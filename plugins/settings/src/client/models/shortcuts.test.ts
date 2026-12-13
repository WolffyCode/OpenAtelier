import type { ConfigProblem, DisplayText, KeyboardSettings } from '@openatelier/sdk';
import { createMemoryConfig, createRecordingOpen, createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import {
  changedIdsOf,
  isTextShown,
  shortcutSectionsOf,
  keyLabelsOf,
  shortcutSearchItems,
  shortcutsModelOf,
  visibleGroupsOf,
  type ShortcutFilter,
} from './shortcuts.ts';
import { fakeCatalog, SAMPLE_SHORTCUTS, shellGroupOf, treeGroupOf } from './testing.ts';

const MAC: KeyboardSettings = { platform: 'mac', overrides: {} };
const { closeTab, toggleFullScreen, newCardRight, treeSearch } = SAMPLE_SHORTCUTS;
const shell = shellGroupOf([closeTab, toggleFullScreen, newCardRight]);
const tree = treeGroupOf([treeSearch]);
const CLOSE_TAB = 'shell:closeTab';
const FULL_SCREEN = 'shell:toggleFullScreen';
const NEW_CARD = 'shell:newCardRight';
const SEARCH = 'openatelier.agent-tree/tree:search';

async function setup() {
  const { catalog, change, listenerCount } = fakeCatalog([shell, tree]);
  const config = createMemoryConfig();
  const { open, requests } = createRecordingOpen();
  const model = await createTestModel(shortcutsModelOf('mac', catalog), {}, { config, open });
  return { model, config, requests, change, listenerCount };
}

// 测试样例里的名字都是写死的中文字
const textOf = (text: DisplayText): string => (typeof text === 'string' ? text : '');

function shownIdsOf(filter: ShortcutFilter, keyboard: KeyboardSettings = MAC): string[] {
  return visibleGroupsOf([shell, tree], filter, { keyboard, textOf }).flatMap(({ shortcuts }) =>
    shortcuts.map(({ id }) => id),
  );
}

describe('「快捷键」一页（需求 0292：只有一层）', () => {
  test('照清单列各处，装上、卸掉插件时跟着变；收掉就不再听', async () => {
    const { model, change, listenerCount } = await setup();
    expect(model.getState()).toMatchObject({
      groups: [shell, tree],
      editing: null,
      filter: { kind: 'words', query: '' },
    });
    change([shell]);
    expect(model.getState().groups).toEqual([shell]);
    await model.dispose();
    expect(listenerCount()).toBe(0);
  });

  test('搜索跳到一条：那一条亮一下，同一条再来一次再亮；过滤清掉免得它被滤掉；不往下开一层', async () => {
    const { model, requests } = await setup();
    await model.dispatch('filter', { query: '全屏' });
    const hints = { row: CLOSE_TAB };
    await model.dispatch('reveal', { target: {}, hints });
    await model.dispatch('reveal', { target: {}, hints });
    expect(model.getState()).toMatchObject({
      revealed: { row: CLOSE_TAB, count: 2 },
      filter: { kind: 'words', query: '' },
    });
    expect(requests).toEqual([]);
  });

  test('存改过的键的文件里有写错的地方：说得出来，改好了就没了', async () => {
    const { model, config } = await setup();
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

  test('一条恢复默认只去它；全部恢复默认把改过的几条一起去掉，没改过的不动', async () => {
    const { model, config } = await setup();
    config.write('keybindings', {
      overrides: { mac: { [CLOSE_TAB]: ['Meta+J'], [SEARCH]: [] } },
    });
    await model.dispatch('reset', { id: SEARCH });
    await model.dispatch('resetAll', {});
    expect(config.updates.map(({ changes }) => changes)).toEqual([
      [{ op: 'remove', path: ['overrides', 'mac', SEARCH] }],
      [{ op: 'remove', path: ['overrides', 'mac', CLOSE_TAB] }],
    ]);
  });

  test('没改过的时候全部恢复默认什么都不存', async () => {
    const { model, config } = await setup();
    await model.dispatch('resetAll', {});
    expect(config.updates).toEqual([]);
  });
});

describe('这一页自己的过滤（只滤这一页、不跳走）', () => {
  test('按名字滤：每个词都要对上；空的、全是空格的不滤；一条都没有的组不要', () => {
    const all = [CLOSE_TAB, FULL_SCREEN, NEW_CARD, SEARCH];
    expect(shownIdsOf({ kind: 'words', query: '' })).toEqual(all);
    expect(shownIdsOf({ kind: 'words', query: '   ' })).toEqual(all);
    expect(shownIdsOf({ kind: 'words', query: '关页签' })).toEqual([CLOSE_TAB]);
    expect(shownIdsOf({ kind: 'words', query: '插 卡' })).toEqual([NEW_CARD]);
    expect(
      visibleGroupsOf([shell, tree], { kind: 'words', query: '搜索' }, { keyboard: MAC, textOf }),
    ).toEqual([tree]);
    expect(shownIdsOf({ kind: 'words', query: '没有这个' })).toEqual([]);
  });

  test('写成组合键按键滤：⌘W、cmd w、大小写都认；比的是生效的键，一个不差', () => {
    expect(shownIdsOf({ kind: 'words', query: '⌘W' })).toEqual([CLOSE_TAB]);
    expect(shownIdsOf({ kind: 'words', query: 'cmd w' })).toEqual([CLOSE_TAB]);
    // 写成组合键时一个不差：⌘F 不连全屏的 ⌃⌘F
    expect(shownIdsOf({ kind: 'words', query: 'CMD+F' })).toEqual([SEARCH]);
    expect(shownIdsOf({ kind: 'words', query: 'ctrl cmd f' })).toEqual([FULL_SCREEN]);
    const changed: KeyboardSettings = { platform: 'mac', overrides: { [CLOSE_TAB]: ['Meta+J'] } };
    expect(shownIdsOf({ kind: 'words', query: 'cmd j' }, changed)).toEqual([CLOSE_TAB]);
    expect(shownIdsOf({ kind: 'words', query: 'cmd w' }, changed)).toEqual([]);
  });

  test('手势那几行：按名字滤跟快捷键一样；写成组合键、按键找时不列（它们没有键）', () => {
    const texts = ['平移画布', '⌘ + 拖'];
    expect(isTextShown(texts, { kind: 'words', query: '' }, 'mac')).toBe(true);
    expect(isTextShown(texts, { kind: 'words', query: '平移 拖' }, 'mac')).toBe(true);
    expect(isTextShown(texts, { kind: 'words', query: '缩放' }, 'mac')).toBe(false);
    expect(isTextShown(texts, { kind: 'words', query: 'cmd w' }, 'mac')).toBe(false);
    expect(isTextShown(texts, { kind: 'key', key: null }, 'mac')).toBe(false);
  });

  test('按键找：比写全的键，一个不差；还没按时都列着', () => {
    expect(shownIdsOf({ kind: 'key', key: null })).toHaveLength(4);
    expect(shownIdsOf({ kind: 'key', key: 'Meta+Ctrl+F' })).toEqual([FULL_SCREEN]);
    expect(shownIdsOf({ kind: 'key', key: 'Meta+F' })).toEqual([SEARCH]);
    expect(shownIdsOf({ kind: 'key', key: 'Shift+Meta+W' })).toEqual([]);
  });

  test('滤、按键找、按下的键都记在页上；开始滤就不改键了', async () => {
    const { model } = await setup();
    await model.dispatch('edit', { id: CLOSE_TAB, slot: 0 });
    await model.dispatch('filter', { query: 'cmd w' });
    expect(model.getState()).toMatchObject({
      filter: { kind: 'words', query: 'cmd w' },
      editing: null,
    });
    await model.dispatch('findByKey', {});
    expect(model.getState().filter).toEqual({ kind: 'key', key: null });
    await model.dispatch('filterByKey', { key: 'Meta+W' });
    expect(model.getState().filter).toEqual({ kind: 'key', key: 'Meta+W' });
  });

  test('按键找还在等按键时点了键帽：改那一条，按键找不等了；已经按下的键留着', async () => {
    const { model } = await setup();
    await model.dispatch('findByKey', {});
    await model.dispatch('edit', { id: CLOSE_TAB, slot: 0 });
    expect(model.getState()).toMatchObject({
      filter: { kind: 'words', query: '' },
      editing: { id: CLOSE_TAB },
    });
    await model.dispatch('filterByKey', { key: 'Meta+W' });
    await model.dispatch('edit', { id: CLOSE_TAB, slot: 0 });
    expect(model.getState().filter).toEqual({ kind: 'key', key: 'Meta+W' });
  });
});

describe('一组分小节（设置稿第 4.3 节）', () => {
  test('按什么时候管用分：在哪都能按、焦点在卡上、设置开着时（设置自己的命令）、组件有焦点时；一节里照登记的先后', () => {
    const { searchSettings } = SAMPLE_SHORTCUTS;
    const mixed = shellGroupOf([closeTab, searchSettings, newCardRight, toggleFullScreen]);
    expect(
      shortcutSectionsOf(mixed).map(({ when, shortcuts }) => [when, shortcuts.map(({ id }) => id)]),
    ).toEqual([
      ['global', [NEW_CARD, FULL_SCREEN]],
      ['card', [CLOSE_TAB]],
      ['settings', ['shell:searchSettings']],
    ]);
    expect(shortcutSectionsOf(tree).map(({ when }) => when)).toEqual(['content']);
  });
});

describe('键怎么写、怎么搜', () => {
  test('写生效的键：照当前系统的写法，覆盖表改了就是改后的，设成「不用」是空的', () => {
    expect(keyLabelsOf(toggleFullScreen, MAC)).toEqual(['⌘↩', '⌃⌘F']);
    expect(keyLabelsOf(treeSearch, { platform: 'other', overrides: {} })).toEqual(['Ctrl+F']);
    const overrides = { [CLOSE_TAB]: ['Meta+J'], [FULL_SCREEN]: [] };
    expect(keyLabelsOf(closeTab, { platform: 'mac', overrides })).toEqual(['⌘J']);
    expect(keyLabelsOf(toggleFullScreen, { platform: 'mac', overrides })).toEqual([]);
  });

  test('改过的几条：生效的键跟默认不一样的才算', () => {
    expect(changedIdsOf([shell, tree], MAC)).toEqual([]);
    const overrides = { [CLOSE_TAB]: ['Meta+W'], [SEARCH]: [] };
    expect(changedIdsOf([shell, tree], { platform: 'mac', overrides })).toEqual([SEARCH]);
  });

  test('每条都搜得到：写着在哪一处、什么键；点了开到这一页，那一条亮一下（需求 0292）', () => {
    expect(shortcutSearchItems([shellGroupOf([closeTab, toggleFullScreen]), tree], MAC)).toEqual([
      { title: '关页签', under: '外壳', detail: '⌘W', path: [], hints: { row: CLOSE_TAB } },
      { title: '全屏', under: '外壳', detail: '⌘↩ ⌃⌘F', path: [], hints: { row: FULL_SCREEN } },
      { title: '搜索', under: 'agent对话树', detail: '⌘F', path: [], hints: { row: SEARCH } },
    ]);
  });
});

import { RemoteError, type ShortcutGroup } from '@openatelier/sdk';
import { createMemoryConfig, createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { createShortcutGroupModel } from './shortcuts.ts';
import { fakeCatalog } from './testing.ts';

const shell: ShortcutGroup = {
  owner: 'shell',
  title: '外壳',
  source: 'shell',
  shortcuts: [
    { id: 'shell:newCardRight', title: '在右边插一张卡', keys: ['Meta+D'], layer: 'global' },
    { id: 'shell:nextCard', title: '下一张卡', keys: ['Meta+]'], layer: 'global' },
    {
      id: 'shell:toggleFullScreen',
      title: '全屏',
      keys: ['Meta+Enter', 'Meta+Ctrl+F'],
      layer: 'global',
    },
  ],
};
const tree: ShortcutGroup = {
  owner: 'openatelier.agents/tree',
  title: '对话树',
  source: 'component',
  shortcuts: [
    { id: 'openatelier.agents/tree:search', title: '搜索', keys: ['Mod+F'], layer: 'content' },
  ],
};
const NEXT_CARD = 'shell:nextCard';
const NEW_CARD = 'shell:newCardRight';
const SEARCH = 'openatelier.agents/tree:search';

// 改键在一处的表里展开（需求 0081）：先打开这一条所在的那一处，再展开这一条
async function setup(id: string) {
  const config = createMemoryConfig();
  const { catalog, change } = fakeCatalog([shell, tree]);
  const owner = id.startsWith('shell:') ? shell.owner : tree.owner;
  const group = await createTestModel(
    createShortcutGroupModel('mac'),
    { owner },
    { config, shortcuts: catalog },
  );
  await group.dispatch('edit', { id });
  const model = {
    getState: () => {
      const { editing } = group.getState();
      if (editing === null) {
        throw new Error('没展开改键');
      }
      return editing;
    },
    dispatch: group.dispatch.bind(group),
  };
  return { config, model, group, changeCatalog: change };
}

describe('在表里展开改一条快捷键（需求 0052、0081）', () => {
  test('同一时间只展开一条；再点同一条、收起都是收回去', async () => {
    const { group } = await setup(NEXT_CARD);
    expect(group.getState().editing).toMatchObject({ id: NEXT_CARD, keys: ['Meta+]'] });
    await group.dispatch('edit', { id: NEW_CARD });
    expect(group.getState().editing).toMatchObject({ id: NEW_CARD, keys: ['Meta+D'] });
    await group.dispatch('edit', { id: NEW_CARD });
    expect(group.getState().editing).toBeNull();
    await group.dispatch('edit', { id: NEXT_CARD });
    await group.dispatch('closeEdit', {});
    expect(group.getState().editing).toBeNull();
  });

  test('没展开时改键的命令什么都不做', async () => {
    const { config, group } = await setup(NEXT_CARD);
    await group.dispatch('closeEdit', {});
    await group.dispatch('tryKey', { key: 'Meta+J' });
    await group.dispatch('reset', {});
    expect(config.updates).toEqual([]);
    expect(group.getState().editing).toBeNull();
  });

  test('录到一个没人用的键：加在后面，存的是写全的键；改过了', async () => {
    const { config, model } = await setup(SEARCH);
    expect(model.getState()).toMatchObject({ keys: ['Meta+F'], isChanged: false });
    await model.dispatch('listen', {});
    expect(model.getState().attempt).toEqual({ kind: 'listening' });
    await model.dispatch('tryKey', { key: 'Meta+G' });
    expect(model.getState()).toMatchObject({
      keys: ['Meta+F', 'Meta+G'],
      isChanged: true,
      attempt: { kind: 'idle' },
    });
    expect(config.updates).toEqual([
      {
        category: 'keybindings',
        changes: [{ op: 'set', path: ['overrides', 'mac', SEARCH], value: ['Meta+F', 'Meta+G'] }],
      },
    ]);
  });

  test('不录了、录到已经是它的键：什么都不改', async () => {
    const { config, model } = await setup(NEXT_CARD);
    await model.dispatch('listen', {});
    await model.dispatch('stop', {});
    expect(model.getState().attempt).toEqual({ kind: 'idle' });
    await model.dispatch('listen', {});
    await model.dispatch('tryKey', { key: 'Meta+]' });
    expect(model.getState().attempt).toEqual({ kind: 'idle' });
    expect(config.updates).toEqual([]);
  });

  test('不能用的键：说原因，不存', async () => {
    const { config, model } = await setup(NEXT_CARD);
    await model.dispatch('listen', {});
    await model.dispatch('tryKey', { key: 'Meta+Enter' });
    expect(model.getState().attempt).toEqual({
      kind: 'refused',
      key: 'Meta+Enter',
      reason: 'full-screen',
    });
    expect(config.updates).toEqual([]);
  });

  test('同一处有人用：先问；换过来是两条一起改，算了是都不动', async () => {
    const { config, model } = await setup(NEXT_CARD);
    await model.dispatch('listen', {});
    await model.dispatch('tryKey', { key: 'Meta+D' });
    const taken = { kind: 'taken', key: 'Meta+D', holder: shell.shortcuts[0] };
    expect(model.getState()).toMatchObject({ keys: ['Meta+]'], attempt: taken });
    await model.dispatch('stop', {});
    expect(config.updates).toEqual([]);

    await model.dispatch('listen', {});
    await model.dispatch('tryKey', { key: 'Meta+D' });
    await model.dispatch('takeOver', {});
    expect(model.getState()).toMatchObject({
      keys: ['Meta+]', 'Meta+D'],
      attempt: { kind: 'idle' },
    });
    expect(config.updates).toEqual([
      {
        category: 'keybindings',
        changes: [
          { op: 'set', path: ['overrides', 'mac', NEW_CARD], value: [] },
          { op: 'set', path: ['overrides', 'mac', NEXT_CARD], value: ['Meta+]', 'Meta+D'] },
        ],
      },
    ]);
  });

  test('一个个去掉，去光了是「不用」；恢复默认、改回跟默认一样都是去掉那一项', async () => {
    const { config, model } = await setup(NEXT_CARD);
    await model.dispatch('removeKey', { key: 'Meta+]' });
    expect(model.getState()).toMatchObject({ keys: [], isChanged: true });
    await model.dispatch('reset', {});
    expect(model.getState()).toMatchObject({ keys: ['Meta+]'], isChanged: false });
    await model.dispatch('removeKey', { key: 'Meta+]' });
    await model.dispatch('tryKey', { key: 'Meta+]' });
    expect(model.getState().isChanged).toBe(false);
    const path = ['overrides', 'mac', NEXT_CARD];
    expect(config.updates.map(({ changes }) => changes)).toEqual([
      [{ op: 'set', path, value: [] }],
      [{ op: 'remove', path }],
      [{ op: 'set', path, value: [] }],
      [{ op: 'remove', path }],
    ]);
  });

  test('别处改了、手改了文件：跟着变，撞上的也跟着说', async () => {
    const { config, model } = await setup(NEXT_CARD);
    config.write('keybindings', { overrides: { mac: { [SEARCH]: ['Meta+]'] } } });
    expect(model.getState().overlaps).toEqual([
      { kind: 'covered-inside', key: 'Meta+]', place: '对话树', other: '搜索' },
    ]);
  });

  test('没改成：键不变，说出为什么；再录就不说了', async () => {
    const { config, model } = await setup(NEXT_CARD);
    config.failNextUpdate(new RemoteError({ code: 'UNAVAILABLE', message: '没连上' }));
    await model.dispatch('tryKey', { key: 'Meta+J' });
    expect(model.getState()).toMatchObject({
      keys: ['Meta+]'],
      attempt: { kind: 'idle' },
      failure: 'offline',
    });
    await model.dispatch('listen', {});
    expect(model.getState().failure).toBeNull();
  });

  test('声明它的插件卸掉了：没有这一条，什么都改不了；装回来又有', async () => {
    const { config, model, changeCatalog } = await setup(SEARCH);
    changeCatalog([shell]);
    expect(model.getState()).toMatchObject({ located: null, keys: [] });
    await model.dispatch('tryKey', { key: 'Meta+G' });
    await model.dispatch('reset', {});
    expect(config.updates).toEqual([]);
    changeCatalog([shell, tree]);
    expect(model.getState()).toMatchObject({ keys: ['Meta+F'] });
  });
});

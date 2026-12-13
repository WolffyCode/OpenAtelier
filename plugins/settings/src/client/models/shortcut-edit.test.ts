import { RemoteError } from '@openatelier/sdk';
import { createMemoryConfig, createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { shortcutsModelOf } from './shortcuts.ts';
import { fakeCatalog, SAMPLE_SHORTCUTS, shellGroupOf, treeGroupOf } from './testing.ts';

const { newCardRight, nextCard, toggleFullScreen, treeSearch } = SAMPLE_SHORTCUTS;
const shell = shellGroupOf([newCardRight, nextCard, toggleFullScreen]);
const tree = treeGroupOf([treeSearch]);
const NEXT_CARD = 'shell:nextCard';
const NEW_CARD = 'shell:newCardRight';
const FULL_SCREEN = 'shell:toggleFullScreen';
const SEARCH = 'openatelier.agent-tree/tree:search';
const IDLE_PAGE = { editing: null, failure: null };

async function setup() {
  const config = createMemoryConfig();
  const { catalog, change } = fakeCatalog([shell, tree]);
  const model = await createTestModel(shortcutsModelOf('mac', catalog), {}, { config });
  const editing = () => model.getState().editing;
  const savedChanges = () => config.updates.map(({ changes }) => changes);
  return { config, model, editing, savedChanges, changeCatalog: change };
}

describe('在键帽上原地改（需求 0292）', () => {
  test('点一个键帽：那个键变成蓝框等着按；点「＋」、点「不用」是在最后再加一个；同一时间只改一个', async () => {
    const { model, editing } = await setup();
    await model.dispatch('edit', { id: FULL_SCREEN, slot: 1 });
    expect(editing()).toMatchObject({
      id: FULL_SCREEN,
      slot: 1,
      keys: ['Meta+Enter', 'Meta+Ctrl+F'],
      attempt: { kind: 'listening' },
    });
    await model.dispatch('edit', { id: NEXT_CARD });
    expect(editing()).toMatchObject({ id: NEXT_CARD, slot: null });
    // 键帽的位置比现有的键多（刚被别处去掉了）：当成再加一个
    await model.dispatch('edit', { id: NEXT_CARD, slot: 3 });
    expect(editing()).toMatchObject({ id: NEXT_CARD, slot: null });
    await model.dispatch('closeEdit', {});
    expect(editing()).toBeNull();
  });

  test('录到没人用的键：换掉点的那个，存的是写全的键；存了就收起', async () => {
    const { model, savedChanges } = await setup();
    await model.dispatch('edit', { id: FULL_SCREEN, slot: 1 });
    await model.dispatch('tryKey', { key: 'Shift+Meta+F' });
    expect(model.getState()).toMatchObject(IDLE_PAGE);
    expect(savedChanges()).toEqual([
      [
        {
          op: 'set',
          path: ['overrides', 'mac', FULL_SCREEN],
          value: ['Meta+Enter', 'Shift+Meta+F'],
        },
      ],
    ]);
  });

  test('点「＋」录到的键加在最后', async () => {
    const { model, savedChanges } = await setup();
    await model.dispatch('edit', { id: SEARCH });
    await model.dispatch('tryKey', { key: 'Meta+G' });
    expect(savedChanges()).toEqual([
      [{ op: 'set', path: ['overrides', 'mac', SEARCH], value: ['Meta+F', 'Meta+G'] }],
    ]);
  });

  test('没改键时改键的命令什么都不做', async () => {
    const { model, config } = await setup();
    await model.dispatch('tryKey', { key: 'Meta+J' });
    await model.dispatch('takeOver', {});
    await model.dispatch('removeKey', {});
    await model.dispatch('listen', {});
    expect(config.updates).toEqual([]);
    expect(model.getState()).toMatchObject(IDLE_PAGE);
  });

  test('录到的就是它已有的键：什么都不存，收起', async () => {
    const { model, config } = await setup();
    await model.dispatch('edit', { id: FULL_SCREEN, slot: 0 });
    await model.dispatch('tryKey', { key: 'Meta+Ctrl+F' });
    expect(config.updates).toEqual([]);
    expect(model.getState()).toMatchObject(IDLE_PAGE);
  });

  test('不让用的键：说原因，蓝框不收、接着录，下一个能用的照样存', async () => {
    const { model, config, editing } = await setup();
    await model.dispatch('edit', { id: NEXT_CARD, slot: 0 });
    await model.dispatch('tryKey', { key: 'Meta+Enter' });
    expect(editing()?.attempt).toEqual({
      kind: 'refused',
      key: 'Meta+Enter',
      reason: 'full-screen',
    });
    expect(config.updates).toEqual([]);
    await model.dispatch('tryKey', { key: 'Meta+J' });
    expect(model.getState()).toMatchObject(IDLE_PAGE);
    expect(config.updates).toHaveLength(1);
  });

  test('同一处有人用：先问；「换一个键」回到蓝框接着录、不动别人，「取消」收起、什么都不存', async () => {
    const { model, config, editing } = await setup();
    await model.dispatch('edit', { id: NEXT_CARD, slot: 0 });
    await model.dispatch('tryKey', { key: 'Meta+D' });
    expect(editing()).toMatchObject({
      keys: ['Meta+]'],
      attempt: { kind: 'taken', key: 'Meta+D', holder: newCardRight },
    });
    await model.dispatch('listen', {});
    expect(editing()).toMatchObject({ id: NEXT_CARD, slot: 0, attempt: { kind: 'listening' } });
    await model.dispatch('tryKey', { key: 'Meta+D' });
    await model.dispatch('closeEdit', {});
    expect(model.getState()).toMatchObject(IDLE_PAGE);
    expect(config.updates).toEqual([]);
  });

  test('拿过来：两条一起改，那一条少了这个键，这一条换掉点的那个', async () => {
    const { model, savedChanges } = await setup();
    await model.dispatch('edit', { id: NEXT_CARD, slot: 0 });
    await model.dispatch('tryKey', { key: 'Meta+D' });
    await model.dispatch('takeOver', {});
    expect(model.getState()).toMatchObject(IDLE_PAGE);
    expect(savedChanges()).toEqual([
      [
        { op: 'set', path: ['overrides', 'mac', NEW_CARD], value: [] },
        { op: 'set', path: ['overrides', 'mac', NEXT_CARD], value: ['Meta+D'] },
      ],
    ]);
  });

  test('⌫ 去掉正在改的那个键，去光了是「不用」，存了就收起；在加新的时 ⌫ 不去掉别的', async () => {
    const { model, savedChanges } = await setup();
    await model.dispatch('edit', { id: FULL_SCREEN, slot: 1 });
    await model.dispatch('removeKey', {});
    // 存的时候配置先变、那个键先没了，也是收起，不当成接着再加一个
    expect(model.getState()).toMatchObject(IDLE_PAGE);
    await model.dispatch('edit', { id: NEXT_CARD });
    await model.dispatch('removeKey', {});
    await model.dispatch('edit', { id: NEXT_CARD, slot: 0 });
    await model.dispatch('removeKey', {});
    expect(model.getState()).toMatchObject(IDLE_PAGE);
    expect(savedChanges()).toEqual([
      [{ op: 'set', path: ['overrides', 'mac', FULL_SCREEN], value: ['Meta+Enter'] }],
      [{ op: 'set', path: ['overrides', 'mac', NEXT_CARD], value: [] }],
    ]);
  });

  test('改回跟默认一样：从配置里去掉那一项', async () => {
    const { model, config, savedChanges } = await setup();
    config.write('keybindings', { overrides: { mac: { [NEXT_CARD]: ['Meta+J'] } } });
    await model.dispatch('edit', { id: NEXT_CARD, slot: 0 });
    await model.dispatch('tryKey', { key: 'Meta+]' });
    expect(savedChanges()).toEqual([[{ op: 'remove', path: ['overrides', 'mac', NEXT_CARD] }]]);
  });

  test('别处改了、手改了文件：正在改的那一条跟着变，撞上的也跟着说；换的那个键没了就收起', async () => {
    const { model, config, editing } = await setup();
    await model.dispatch('edit', { id: NEXT_CARD, slot: 0 });
    config.write('keybindings', { overrides: { mac: { [SEARCH]: ['Meta+]'] } } });
    expect(editing()?.overlaps).toEqual([
      { kind: 'covered-inside', key: 'Meta+]', place: 'agent对话树', other: '搜索' },
    ]);
    config.write('keybindings', { overrides: { mac: { [NEXT_CARD]: [] } } });
    expect(editing()).toBeNull();
  });

  test('没改成：收起，键不变，说出为什么；再点键帽就不说了', async () => {
    const { model, config } = await setup();
    config.failNextUpdate(new RemoteError({ code: 'UNAVAILABLE', message: '没连上' }));
    await model.dispatch('edit', { id: NEXT_CARD, slot: 0 });
    await model.dispatch('tryKey', { key: 'Meta+J' });
    expect(model.getState()).toMatchObject({ editing: null, failure: 'offline' });
    await model.dispatch('edit', { id: NEXT_CARD, slot: 0 });
    expect(model.getState().failure).toBeNull();
  });

  test('恢复默认没存成：也说出为什么', async () => {
    const { model, config } = await setup();
    config.write('keybindings', { overrides: { mac: { [NEXT_CARD]: ['Meta+J'] } } });
    config.failNextUpdate(new RemoteError({ code: 'PERMISSION_DENIED', message: '只读' }));
    await model.dispatch('resetAll', {});
    expect(model.getState().failure).toBe('file');
  });

  test('存还没回来时点了另一个键帽：命令排着队，存完收起这一条，再开点的那一个（0292 一审 S1）', async () => {
    const config = createMemoryConfig();
    const gate = Promise.withResolvers<void>();
    const slow: typeof config = {
      ...config,
      update: async (definition, changes) => {
        await gate.promise;
        await config.update(definition, changes);
      },
    };
    const { catalog } = fakeCatalog([shell, tree]);
    const model = await createTestModel(shortcutsModelOf('mac', catalog), {}, { config: slow });
    await model.dispatch('edit', { id: FULL_SCREEN, slot: 1 });
    const saving = model.dispatch('tryKey', { key: 'Shift+Meta+F' });
    const opening = model.dispatch('edit', { id: NEXT_CARD, slot: 0 });
    gate.resolve();
    await Promise.all([saving, opening]);
    expect(config.updates).toHaveLength(1);
    expect(model.getState().editing).toMatchObject({
      id: NEXT_CARD,
      slot: 0,
      attempt: { kind: 'listening' },
    });
  });

  test('声明它的插件卸掉了：正在改的收起，什么都不存', async () => {
    const { model, config, changeCatalog } = await setup();
    await model.dispatch('edit', { id: SEARCH, slot: 0 });
    changeCatalog([shell]);
    expect(model.getState().editing).toBeNull();
    await model.dispatch('tryKey', { key: 'Meta+G' });
    expect(config.updates).toEqual([]);
  });
});

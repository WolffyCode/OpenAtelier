import { Context as RootContext } from 'cordis';
import { describe, expect, test } from 'vitest';
import { canvasModel } from '../models/canvas-model.ts';
import { createModelInstance } from '../models/model-instance.ts';
import { canvasOf, cardId, tabId, tabNamed, TEXT, VIEWER } from './testing.ts';

// 跳转规则的两条命令和挪页签之后的跟随，都经画布模型的命令走一遍：输入按 schema 校验，一条命令一次写完

const LINKED = canvasOf([
  { name: 'links', col: 0, tabs: [{ name: 'links', bound: { companion: 'companion' } }] },
  { name: 'companion', col: 8 },
  { name: 'note', col: 16 },
]);

function startCanvas() {
  return createModelInstance({
    parent: new RootContext(),
    id: 'canvas_test',
    definition: canvasModel,
    params: { scrollCol: LINKED.scrollCol, cards: LINKED.cards },
  });
}

describe('画布模型上的跳转命令', () => {
  test('setJumpRules 整套换掉页签自己改的规则；指定的卡不在这张画布上、规则写错时被拒，状态不变', async () => {
    const canvas = await startCanvas();
    const jump = { [TEXT]: { target: 'existing', cardId: cardId('note') } } as const;
    await canvas.dispatch('setJumpRules', { tabId: tabId('links'), jump });
    expect(tabNamed(canvas.getState(), 'links').jump).toEqual(jump);
    const before = canvas.getState();
    await expect(
      canvas.dispatch('setJumpRules', {
        tabId: tabId('links'),
        jump: { [TEXT]: { target: 'existing', cardId: cardId('missing') } },
      }),
    ).rejects.toThrow('画布上没有卡片');
    await expect(
      canvas.dispatch('setJumpRules', {
        tabId: tabId('links'),
        jump: { [TEXT]: { target: 'bound', group: '' } },
      }),
    ).rejects.toThrow('Too small');
    expect(canvas.getState()).toBe(before);
    await canvas.dispatch('setJumpRules', { tabId: tabId('links'), jump: {} });
    expect(tabNamed(canvas.getState(), 'links')).toMatchObject({
      jump: {},
      bound: { companion: cardId('companion') },
    });
  });

  test('openFromTab 一条命令里新开卡、新增页签、记下固定住的卡', async () => {
    const canvas = await startCanvas();
    const notified: number[] = [];
    canvas.subscribe(() => notified.push(canvas.getState().cards.length));
    await canvas.dispatch('closeCard', { cardId: cardId('companion'), viewCol: 0 });
    const output = await canvas.dispatch('openFromTab', {
      sourceTabId: tabId('links'),
      kind: TEXT,
      factory: { target: 'bound', group: 'companion' },
      tab: { kind: 'content', component: VIEWER, params: { title: 'a' } },
      size: { w: 6, h: 6 },
      showingTabIds: [],
      viewCol: 0,
    });
    expect(output).toMatchObject({ status: 'opened', isNewCard: true, isFallback: false });
    expect(notified).toEqual([2, 3]);
    expect(tabNamed(canvas.getState(), 'links').bound).toEqual({ companion: output.cardId });
  });

  test('mergeCards、moveTab 执行完，规则和固定目标跟着页签走', async () => {
    const canvas = await startCanvas();
    await canvas.dispatch('mergeCards', {
      sourceCardId: cardId('companion'),
      targetCardId: cardId('note'),
      viewCol: 0,
    });
    expect(tabNamed(canvas.getState(), 'links').bound).toEqual({ companion: cardId('note') });
    await canvas.dispatch('moveTab', {
      tabId: tabId('links'),
      to: { kind: 'card', cardId: cardId('note') },
      viewCol: 0,
    });
    expect(tabNamed(canvas.getState(), 'links').bound).toEqual({});
  });
});

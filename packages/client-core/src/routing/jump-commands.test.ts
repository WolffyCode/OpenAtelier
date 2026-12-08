import { Context as RootContext } from 'cordis';
import { describe, expect, test } from 'vitest';
import { canvasModel } from '../models/canvas-model.ts';
import { createModelInstance } from '../models/model-instance.ts';
import { canvasOf, cardId, tabId, tabNamed, TEXT, VIEWER } from './testing.ts';

// 跳转规则的两条命令和挪页签之后的跟随，都经画布模型的命令走一遍：输入按 schema 校验，一条命令一次写完

const LINKED = canvasOf(
  [
    { name: 'links', col: 0 },
    { name: 'companion', col: 8 },
    { name: 'note', col: 16 },
  ],
  { group_companion: 'companion' },
);

const OPEN_TEXT = {
  sourceTabId: tabId('links'),
  kind: TEXT,
  factory: { target: 'bound' as const, group: 'group_companion' },
  tab: { kind: 'content' as const, component: VIEWER, params: { title: 'a' } },
  size: { w: 6, h: 6 },
  showingTabIds: [],
  viewCol: 0,
};

function startCanvas() {
  return createModelInstance({
    parent: new RootContext(),
    id: 'canvas_test',
    definition: canvasModel,
    params: { scrollCol: LINKED.scrollCol, cards: LINKED.cards, groupCards: LINKED.groupCards },
  });
}

describe('画布模型上的跳转命令', () => {
  test('setJumpRules 一次换掉几个页签自己改的规则；指定的卡不在、页签不在、规则写错时整条被拒，状态不变', async () => {
    const canvas = await startCanvas();
    const jump = { [TEXT]: { target: 'existing', cardId: cardId('note') } } as const;
    const other = { [TEXT]: { target: 'new' } } as const;
    await canvas.dispatch('setJumpRules', {
      rules: { [tabId('links')]: jump, [tabId('companion')]: other },
    });
    expect(tabNamed(canvas.getState(), 'links').jump).toEqual(jump);
    expect(tabNamed(canvas.getState(), 'companion').jump).toEqual(other);
    const before = canvas.getState();
    await expect(
      canvas.dispatch('setJumpRules', {
        rules: { [tabId('links')]: { [TEXT]: { target: 'existing', cardId: cardId('missing') } } },
      }),
    ).rejects.toThrow('画布上没有卡片');
    await expect(
      canvas.dispatch('setJumpRules', {
        rules: { [tabId('links')]: {}, [tabId('missing')]: {} },
      }),
    ).rejects.toThrow('画布上没有页签 tab_missing');
    await expect(
      canvas.dispatch('setJumpRules', {
        rules: { [tabId('links')]: { [TEXT]: { target: 'bound', group: '' } } },
      }),
    ).rejects.toThrow('Too small');
    expect(canvas.getState()).toBe(before);
    await canvas.dispatch('setJumpRules', { rules: { [tabId('links')]: {} } });
    expect(tabNamed(canvas.getState(), 'links').jump).toEqual({});
    expect(canvas.getState().groupCards).toEqual({ group_companion: cardId('companion') });
  });

  test('openFromTab 一条命令里新开卡、新增页签、记下这一组固定住的卡', async () => {
    const canvas = await startCanvas();
    const notified: number[] = [];
    canvas.subscribe(() => notified.push(canvas.getState().cards.length));
    await canvas.dispatch('closeCard', { cardId: cardId('companion'), viewCol: 0 });
    const output = await canvas.dispatch('openFromTab', OPEN_TEXT);
    expect(output).toMatchObject({ status: 'opened', isNewCard: true, isFallback: false });
    expect(notified).toEqual([2, 3]);
    expect(canvas.getState().groupCards).toEqual({ group_companion: output.cardId });
  });

  test('mergeCards 执行完组固定的卡跟着走；moveTab 把页签挪进组固定的那张卡，组照样留着，从它打开时新开一张、整组改到新卡', async () => {
    const canvas = await startCanvas();
    await canvas.dispatch('mergeCards', {
      sourceCardId: cardId('companion'),
      targetCardId: cardId('note'),
      viewCol: 0,
    });
    expect(canvas.getState().groupCards).toEqual({ group_companion: cardId('note') });
    await canvas.dispatch('moveTab', {
      tabId: tabId('links'),
      to: { kind: 'card', cardId: cardId('note') },
      viewCol: 0,
    });
    expect(canvas.getState().groupCards).toEqual({ group_companion: cardId('note') });
    const output = await canvas.dispatch('openFromTab', OPEN_TEXT);
    expect(output).toMatchObject({ status: 'opened', isNewCard: true });
    expect(output.cardId).not.toBe(cardId('note'));
    expect(canvas.getState().groupCards).toEqual({ group_companion: output.cardId });
  });
});

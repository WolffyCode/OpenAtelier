import { cardIdSchema, tabIdSchema } from '@openatelier/client-core';
import { expect, test } from 'vitest';
import { createLinkStore } from './link-store.ts';

const CARD = cardIdSchema.parse('card_a');
const TAB = tabIdSchema.parse('tab_a');
const LONG_AFTER = 10_000;

test('开面板时清掉点选和停留的行；到达提示、找卡闪一下亮够了就撤掉', () => {
  const store = createLinkStore();
  store.getState().startPicking({ tabId: TAB, kind: 'openatelier.test/text' });
  store.getState().openPanel({ kind: 'card', cardId: CARD });
  expect(store.getState()).toMatchObject({ panel: { kind: 'card', cardId: CARD }, picking: null });
  // 到达提示和找卡的闪用同一个时钟：页面开得久了，performance.now() 早就超过亮着的时长，写死 0 会先被撤掉
  store.getState().arrive({
    sourceTabId: TAB,
    kind: 'k',
    cardId: CARD,
    tabId: TAB,
    status: 'opened',
    isNewCard: true,
    at: performance.now(),
  });
  store.getState().flashCard(CARD);
  const flashedAt = store.getState().flash?.at ?? 0;
  store.getState().expire(flashedAt);
  expect(store.getState().flash).not.toBeNull();
  expect(store.getState().arrival).not.toBeNull();
  store.getState().expire(flashedAt + LONG_AFTER);
  expect(store.getState()).toMatchObject({ arrival: null, flash: null });
  store.getState().closePanel();
  expect(store.getState().panel).toBeNull();
});

test('段的展开收起从默认那一份开始改；开始点选时收回还没勾的「一起固定」；刚改的那一项亮够了撤掉；关面板全清', () => {
  const store = createLinkStore();
  const other = tabIdSchema.parse('tab_b');
  const row = { tabId: TAB, kind: 'openatelier.test/text' };
  store.getState().openPanel({ kind: 'card', cardId: CARD });
  expect(store.getState().expandedTabIds).toBeNull();
  store.getState().toggleSection(other, new Set([TAB]));
  expect([...(store.getState().expandedTabIds ?? [])]).toEqual([TAB, other]);
  store.getState().toggleSection(TAB, store.getState().expandedTabIds ?? new Set());
  expect([...(store.getState().expandedTabIds ?? [])]).toEqual([other]);
  store.getState().holdTogether(row);
  store.getState().startPicking(row);
  expect(store.getState()).toMatchObject({ pendingTogether: null, picking: row });
  store.getState().nudgePicking();
  expect(store.getState().pickNudges).toBe(1);
  store.getState().stopPicking();
  store.getState().markJustSet(row);
  const setAt = store.getState().justSet?.at ?? 0;
  store.getState().expire(setAt);
  expect(store.getState().justSet).toMatchObject(row);
  store.getState().expire(setAt + LONG_AFTER);
  expect(store.getState().justSet).toBeNull();
  store.getState().closePanel();
  expect(store.getState()).toMatchObject({ panel: null, expandedTabIds: null, picking: null });
});

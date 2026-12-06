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

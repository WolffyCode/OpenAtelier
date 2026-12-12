import { createCardId } from '@openatelier/client-core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createCanvasUiStore, SLIDE_MS } from './canvas-ui-store.ts';

const FIRST = createCardId();
const SECOND = createCardId();
// 第二次滑在第一次开始后这么久：第一次的到点落在第二次的半路上
const SECOND_SLIDE_AFTER_MS = 300;

afterEach(() => {
  vi.useRealTimers();
});

describe('画布的界面状态', () => {
  test('再选中最近那张卡：最近用过的卡还是原来那个数组；选中别的才换', () => {
    const store = createCanvasUiStore();
    store.getState().focusCard(FIRST);
    const recent = store.getState().recentCardIds;
    store.getState().focusCard(FIRST);
    expect(store.getState().recentCardIds).toBe(recent);
    store.getState().focusCard(null);
    expect(store.getState().recentCardIds).toBe(recent);
    store.getState().focusCard(SECOND);
    expect(store.getState().recentCardIds).toEqual([SECOND, FIRST]);
  });

  test('上一次滑还没完又滑一次：从这一次起算满滑的时长才清掉，上一次的到点不提前清', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const store = createCanvasUiStore();
    store.getState().slideCards([FIRST]);
    vi.advanceTimersByTime(SECOND_SLIDE_AFTER_MS);
    store.getState().slideCards([SECOND]);
    vi.advanceTimersByTime(SLIDE_MS - SECOND_SLIDE_AFTER_MS);
    expect([...store.getState().slidingCardIds]).toEqual([SECOND]);
    vi.advanceTimersByTime(SECOND_SLIDE_AFTER_MS);
    expect(store.getState().slidingCardIds.size).toBe(0);
  });
});

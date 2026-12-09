import { describe, expect, test } from 'vitest';
import {
  cardIdsInView,
  cardIdsWanted,
  isSameIds,
  mountNextWaiting,
  nextUnmountAt,
  NO_DRAWN_CARDS,
  PARK_MS,
  settleDrawnCards,
  unmountLongParked,
} from './culling.ts';
import { blankCardAt } from './testing.ts';

const SIZE = { w: 100, h: 100 };

const VIEWPORT = { x: 0, y: 0, w: 1000, h: 800 };
const nearRight = blankCardAt('near-right', { x: 1100, y: 100, ...SIZE });
const inside = blankCardAt('inside', { x: 100, y: 100, ...SIZE });
const nearBelow = blankCardAt('near-below', { x: 100, y: 900, ...SIZE });
const farAway = blankCardAt('far', { x: 5000, y: -4000, ...SIZE });
const cards = [nearRight, inside, nearBelow, farAway];
const [first, second, third] = [inside.id, nearRight.id, nearBelow.id];

describe('该画哪些卡（需求 0186、0193）', () => {
  test('露在视口里的只有视口里那几张', () => {
    expect(cardIdsInView(cards, VIEWPORT)).toEqual([inside.id]);
  });

  test('视口四周外扩 1/4 屏里的都该画，横竖两个方向都算；远处的不画；眼前的排在外扩那一圈前面', () => {
    expect(cardIdsWanted(cards, VIEWPORT, new Set())).toEqual([
      inside.id,
      nearRight.id,
      nearBelow.id,
    ]);
  });

  test('一直要画的卡（放大的、拖着的、选中的）在远处也画，排最前面', () => {
    expect(cardIdsWanted(cards, VIEWPORT, new Set([farAway.id]))[0]).toBe(farAway.id);
  });

  test('两组 id 一样才算一样，顺序也要一样', () => {
    expect(isSameIds([inside.id, farAway.id], [inside.id, farAway.id])).toBe(true);
    expect(isSameIds([inside.id, farAway.id], [farAway.id, inside.id])).toBe(false);
    expect(isSameIds([inside.id], [])).toBe(false);
  });
});

describe('挂哪些卡（需求 0193）', () => {
  const ON_CANVAS = new Set([first, second, third]);

  test('镜头带进来的卡先排队，每帧挂一张，按先后挂', () => {
    const settled = settleDrawnCards(NO_DRAWN_CARDS, [first, second, third], {
      now: 0,
      mountNow: new Set(),
      onCanvas: ON_CANVAS,
    });
    expect([...settled.shown]).toEqual([]);
    expect(settled.waiting).toEqual([first, second, third]);
    const once = mountNextWaiting(settled);
    expect([...once.shown]).toEqual([first]);
    const twice = mountNextWaiting(once);
    expect([...twice.shown]).toEqual([first, second]);
    expect(twice.waiting).toEqual([third]);
  });

  test('要马上挂的（第一次画时是全部，卡片变了时是新来的和一直要画的）不排队，别的照旧排队', () => {
    const settled = settleDrawnCards(NO_DRAWN_CARDS, [first, second, third], {
      now: 0,
      mountNow: new Set([second]),
      onCanvas: ON_CANVAS,
    });
    expect([...settled.shown]).toEqual([second]);
    expect(settled.waiting).toEqual([first, third]);
  });

  test('离开的卡藏起来、记下开始藏的时刻；再结算时照旧记着原来的时刻', () => {
    const shown = settleDrawnCards(NO_DRAWN_CARDS, [first, second], {
      now: 0,
      mountNow: new Set([first, second]),
      onCanvas: ON_CANVAS,
    });
    const left = settleDrawnCards(shown, [first], {
      now: 1000,
      mountNow: new Set(),
      onCanvas: ON_CANVAS,
    });
    expect([...left.shown]).toEqual([first]);
    expect([...left.parked]).toEqual([[second, 1000]]);
    const later = settleDrawnCards(left, [], {
      now: 5000,
      mountNow: new Set(),
      onCanvas: ON_CANVAS,
    });
    expect([...later.parked]).toEqual([
      [second, 1000],
      [first, 5000],
    ]);
  });

  test('藏着的卡回到眼前：马上画，不排队（实例还在，不花挂载的工夫）', () => {
    const shown = settleDrawnCards(NO_DRAWN_CARDS, [first], {
      now: 0,
      mountNow: new Set([first, second]),
      onCanvas: ON_CANVAS,
    });
    const left = settleDrawnCards(shown, [], {
      now: 1000,
      mountNow: new Set(),
      onCanvas: ON_CANVAS,
    });
    const back = settleDrawnCards(left, [first], {
      now: 2000,
      mountNow: new Set(),
      onCanvas: ON_CANVAS,
    });
    expect([...back.shown]).toEqual([first]);
    expect(back.parked.size).toBe(0);
    expect(back.waiting).toEqual([]);
  });

  test('排着队的卡又离开了：不挂、也不藏', () => {
    const settled = settleDrawnCards(NO_DRAWN_CARDS, [first, second], {
      now: 0,
      mountNow: new Set(),
      onCanvas: ON_CANVAS,
    });
    const moved = settleDrawnCards(settled, [first], {
      now: 100,
      mountNow: new Set(),
      onCanvas: ON_CANVAS,
    });
    expect(moved.waiting).toEqual([first]);
    expect(moved.parked.size).toBe(0);
  });

  test('藏够 30 秒才卸：差一毫秒还留着；没有藏着的就没有下一次卸的时刻', () => {
    const shown = settleDrawnCards(NO_DRAWN_CARDS, [first], {
      now: 0,
      mountNow: new Set([first, second]),
      onCanvas: ON_CANVAS,
    });
    expect(nextUnmountAt(shown)).toBeUndefined();
    const left = settleDrawnCards(shown, [], {
      now: 1000,
      mountNow: new Set(),
      onCanvas: ON_CANVAS,
    });
    expect(nextUnmountAt(left)).toBe(1000 + PARK_MS);
    expect(unmountLongParked(left, 1000 + PARK_MS - 1)).toBe(left);
    expect(unmountLongParked(left, 1000 + PARK_MS).parked.size).toBe(0);
  });

  test('关掉的卡（不在画布上了）不藏，直接丢掉；还在画布上的照旧藏起来', () => {
    const shown = settleDrawnCards(NO_DRAWN_CARDS, [first, second], {
      now: 0,
      mountNow: new Set([first, second]),
      onCanvas: ON_CANVAS,
    });
    const closedSecond = new Set([first, third]);
    const left = settleDrawnCards(shown, [], {
      now: 1000,
      mountNow: new Set(),
      onCanvas: closedSecond,
    });
    expect([...left.parked]).toEqual([[first, 1000]]);
    // 藏着的卡被关掉：下一次结算时也丢掉
    const closedFirst = settleDrawnCards(left, [], {
      now: 2000,
      mountNow: new Set(),
      onCanvas: new Set([third]),
    });
    expect(closedFirst.parked.size).toBe(0);
  });

  test('没变就原样返回同一个对象：外壳不重画', () => {
    const shown = settleDrawnCards(NO_DRAWN_CARDS, [first], {
      now: 0,
      mountNow: new Set([first, second]),
      onCanvas: ON_CANVAS,
    });
    expect(
      settleDrawnCards(shown, [first], { now: 9000, mountNow: new Set(), onCanvas: ON_CANVAS }),
    ).toBe(shown);
    expect(mountNextWaiting(shown)).toBe(shown);
  });
});

import { popoverPlacement } from '@openatelier/ui';
import { describe, expect, test } from 'vitest';
import {
  DEFAULT_ISLAND_PLACEMENT,
  islandBandInsets,
  islandBoxOf,
  nearestPlacement,
} from './island-geometry.ts';

const AREA = { width: 1000, height: 600 };
const HORIZONTAL = { width: 200, height: 32 };
const VERTICAL = { width: 34, height: 160 };
const SIZES = { horizontal: HORIZONTAL, vertical: VERTICAL };

describe('浮岛停在哪（需求 0195）', () => {
  test('默认右下角：右边、下边各离 12', () => {
    expect(islandBoxOf(DEFAULT_ISLAND_PLACEMENT, HORIZONTAL, AREA)).toEqual({
      x: 788,
      y: 556,
      ...HORIZONTAL,
    });
  });

  test('沿着边按比例停：下边正中、上边最左、左边最下、右边正中', () => {
    expect(islandBoxOf({ edge: 'bottom', ratio: 0.5 }, HORIZONTAL, AREA)).toMatchObject({
      x: 400,
      y: 556,
    });
    expect(islandBoxOf({ edge: 'top', ratio: 0 }, HORIZONTAL, AREA)).toMatchObject({
      x: 12,
      y: 12,
    });
    expect(islandBoxOf({ edge: 'left', ratio: 1 }, VERTICAL, AREA)).toMatchObject({
      x: 12,
      y: 428,
    });
    expect(islandBoxOf({ edge: 'right', ratio: 0.5 }, VERTICAL, AREA)).toMatchObject({
      x: 954,
      y: 220,
    });
  });

  test('窗口变小：同一个比例按新的大小摆，不跑出去；放不下时贴着起点那一头', () => {
    const smaller = { width: 500, height: 300 };
    expect(islandBoxOf({ edge: 'bottom', ratio: 0.5 }, HORIZONTAL, smaller)).toMatchObject({
      x: 150,
      y: 256,
    });
    const tiny = { width: 150, height: 300 };
    expect(islandBoxOf({ edge: 'bottom', ratio: 1 }, HORIZONTAL, tiny)).toMatchObject({ x: 12 });
  });

  test('松手贴到离浮岛中心最近的那条边上，沿着边停在中心所在的位置', () => {
    expect(nearestPlacement({ center: { x: 500, y: 560 }, sizes: SIZES, area: AREA })).toEqual({
      edge: 'bottom',
      ratio: 0.5,
    });
    expect(nearestPlacement({ center: { x: 112, y: 30 }, sizes: SIZES, area: AREA })).toEqual({
      edge: 'top',
      ratio: 0,
    });
    const nearRight = nearestPlacement({ center: { x: 950, y: 300 }, sizes: SIZES, area: AREA });
    expect(nearRight).toEqual({ edge: 'right', ratio: 0.5 });
  });

  test('横着的浮岛贴在下边的角上，按一下握把（中心不动）还是贴在下边，不会被甩到竖边上', () => {
    const atBottomLeft = islandBoxOf({ edge: 'bottom', ratio: 0 }, HORIZONTAL, AREA);
    const center = { x: atBottomLeft.x + 100, y: atBottomLeft.y + 16 };
    expect(nearestPlacement({ center, sizes: SIZES, area: AREA })).toEqual({
      edge: 'bottom',
      ratio: 0,
    });
  });

  test('放大的卡让开浮岛那一条：只让浮岛那一边', () => {
    expect(islandBandInsets('bottom', false)).toEqual({ top: 0, right: 0, bottom: 56, left: 0 });
    expect(islandBandInsets('right', false)).toEqual({ top: 0, right: 58, bottom: 0, left: 0 });
    // ⌘\\ 收成圆点时不让
    expect(islandBandInsets('bottom', true)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
});

describe('从浮岛弹出的东西放在哪（需求 0195）', () => {
  const SCREEN = AREA;
  const POPUP = { width: 240, height: 180 };

  test('浮岛在右下：往上弹，右边跟浮岛对齐', () => {
    const island = islandBoxOf(DEFAULT_ISLAND_PLACEMENT, HORIZONTAL, AREA);
    const anchor = { x: island.x + 100, y: island.y + 4, width: 40, height: 24 };
    expect(
      popoverPlacement({ edge: 'bottom', bar: island, anchor, popup: POPUP, screen: SCREEN }),
    ).toEqual({ x: 748, y: 370 });
  });

  test('浮岛在左上：往下弹，左边跟浮岛对齐', () => {
    const island = islandBoxOf({ edge: 'top', ratio: 0 }, HORIZONTAL, AREA);
    const anchor = { x: island.x + 20, y: island.y + 4, width: 40, height: 24 };
    expect(
      popoverPlacement({ edge: 'top', bar: island, anchor, popup: POPUP, screen: SCREEN }),
    ).toEqual({ x: 12, y: 50 });
  });

  test('竖着贴在右边：往左弹，跟按钮竖着居中；伸出窗口就往回收', () => {
    const island = islandBoxOf({ edge: 'right', ratio: 1 }, VERTICAL, AREA);
    const anchor = { x: island.x + 3, y: island.y + island.height - 30, width: 28, height: 26 };
    expect(
      popoverPlacement({ edge: 'right', bar: island, anchor, popup: POPUP, screen: SCREEN }),
    ).toEqual({ x: 708, y: 412 });
  });
});

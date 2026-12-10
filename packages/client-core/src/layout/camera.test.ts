import { describe, expect, test } from 'vitest';
import {
  cameraAtActualSize,
  cameraBetween,
  cameraCenteredOn,
  cameraFitting,
  cameraRevealing,
  cameraShowing,
  easeInOutCubic,
  flightDurationOf,
  nextZoomStep,
  zoomAfter,
  zoomTierOf,
  visibleShareOf,
} from './camera.ts';
import { ZOOM_MAX, ZOOM_MIN } from './world.ts';

describe('缩放的三档（需求 0189、0217）', () => {
  test('≥ 50% 照常，30%～50% 缩略，< 30% 摘要', () => {
    expect(zoomTierOf(1, 'full')).toBe('full');
    expect(zoomTierOf(0.55, 'full')).toBe('full');
    expect(zoomTierOf(0.5, 'full')).toBe('full');
    expect(zoomTierOf(0.49, 'full')).toBe('glance');
    expect(zoomTierOf(0.3, 'glance')).toBe('glance');
    expect(zoomTierOf(0.29, 'glance')).toBe('summary');
    expect(zoomTierOf(0.1, 'full')).toBe('summary');
  });

  test('往回换档要多过 3% 才换：停在边上不来回闪', () => {
    expect(zoomTierOf(0.51, 'glance')).toBe('glance');
    expect(zoomTierOf(0.52, 'glance')).toBe('glance');
    expect(zoomTierOf(0.53, 'glance')).toBe('full');
    expect(zoomTierOf(0.31, 'summary')).toBe('summary');
    expect(zoomTierOf(0.33, 'summary')).toBe('glance');
    // 从摘要一下放大到 100%：直接回照常
    expect(zoomTierOf(1, 'summary')).toBe('full');
  });

  test('0.5 乘除过几次的浮点误差算在 50% 上', () => {
    const almostReadable = (0.5 * 3) / 3 - 1e-9;
    expect(zoomTierOf(almostReadable, 'full')).toBe('full');
  });
});

describe('⌘= ⌘- 按档跳（需求 0189、0217）', () => {
  test('10%～200% 每 10% 一档：从 10% 一路往上按，依次是 20%、30% … 200%，档位上没有浮点尾巴', () => {
    const visited = [ZOOM_MIN];
    while ((visited.at(-1) ?? ZOOM_MAX) < ZOOM_MAX) {
      visited.push(nextZoomStep(visited.at(-1) ?? ZOOM_MAX, 1));
    }
    expect(visited).toEqual(Array.from({ length: 20 }, (_, index) => (index + 1) / 10));
  });

  test('在一档上：跳到相邻的那一档', () => {
    expect(nextZoomStep(1, 1)).toBe(1.1);
    expect(nextZoomStep(1, -1)).toBe(0.9);
    expect(nextZoomStep(0.2, -1)).toBe(0.1);
  });

  test('停在两档之间：往哪边按就跳到那边最近的一档', () => {
    expect(nextZoomStep(0.65, 1)).toBe(0.7);
    expect(nextZoomStep(0.65, -1)).toBe(0.6);
  });

  test('浮点误差算在档上：0.7 乘除过几次，往上按跳到 80%，不是停在 70%', () => {
    const almostSeventy = (0.7 * 3) / 3 - 1e-9;
    expect(nextZoomStep(almostSeventy, 1)).toBe(0.8);
  });

  test('到头了停在 10% 和 200%', () => {
    expect(nextZoomStep(2, 1)).toBe(2);
    expect(nextZoomStep(0.1, -1)).toBe(0.1);
  });
});

describe('缩放菜单和 ⌘= ⌘- ⌘0 的三条（需求 0189、0217）', () => {
  test('放大、缩小按档跳，缩放到 100% 不管此刻多少都回 1', () => {
    expect(zoomAfter('zoomIn', 0.5)).toBe(0.6);
    expect(zoomAfter('zoomOut', 0.5)).toBe(0.4);
    expect(zoomAfter('zoomReset', 0.37)).toBe(1);
  });
});

const AREA = { width: 1000, height: 600 };

describe('回 100% 看清一张卡（需求 0189）', () => {
  test('放得下：卡停在画布区正中，缩放 1', () => {
    expect(cameraAtActualSize({ x: 2000, y: 1000, w: 400, h: 200 }, AREA)).toEqual({
      x: 1700,
      y: 800,
      zoom: 1,
    });
  });

  test('哪条边放不下，那条轴就左上对齐、留 28 像素边', () => {
    expect(cameraAtActualSize({ x: 2000, y: 1000, w: 990, h: 200 }, AREA)).toEqual({
      x: 1972,
      y: 800,
      zoom: 1,
    });
  });
});

describe('把一张卡露出来（需求 0186）', () => {
  const camera = { x: 0, y: 0, zoom: 1 };

  test('整个看得见：镜头不动，还是原来那个对象', () => {
    expect(cameraShowing(camera, { x: 100, y: 100, w: 200, h: 100 }, AREA)).toBe(camera);
  });

  test('在右下外面：挪最少，卡离视口边留 28 像素；缩放不变', () => {
    expect(cameraShowing(camera, { x: 1200, y: 700, w: 200, h: 100 }, AREA)).toEqual({
      x: 428,
      y: 228,
      zoom: 1,
    });
  });

  test('比视口还宽：对齐卡的左边', () => {
    expect(cameraShowing(camera, { x: 50, y: 100, w: 1200, h: 100 }, AREA)).toEqual({
      x: 22,
      y: 0,
      zoom: 1,
    });
  });
});

const HOME = { x: 0, y: 0, zoom: 1 };

describe('镜头跟过去要到哪（需求 0190）', () => {
  test('卡已经整个看得见：镜头不动', () => {
    expect(cameraRevealing(HOME, { x: 100, y: 100, w: 300, h: 200 }, AREA)).toBe(HOME);
  });

  test('卡在右边露出一半：只往右挪最少的距离，卡右边留 28 像素', () => {
    const rect = { x: 900, y: 100, w: 300, h: 200 };
    expect(cameraRevealing(HOME, rect, AREA)).toEqual({ x: 1200 + 28 - 1000, y: 0, zoom: 1 });
  });

  test('55% 还算看得清（照常档，需求 0217）：不回 100%，只挪最少的距离', () => {
    const rect = { x: 2000, y: 1000, w: 400, h: 200 };
    expect(cameraRevealing({ x: 0, y: 0, zoom: 0.55 }, rect, AREA).zoom).toBe(0.55);
  });

  test('缩得看不清（小于 50%）：回到 100%，卡摆在画布区正中', () => {
    const rect = { x: 2000, y: 1000, w: 400, h: 200 };
    expect(cameraRevealing({ x: 0, y: 0, zoom: 0.4 }, rect, AREA)).toEqual({
      x: 2000 + 200 - 500,
      y: 1000 + 100 - 300,
      zoom: 1,
    });
  });

  test('卡比画布区还大：回到 100% 时对齐左上，留出边', () => {
    const rect = { x: 2000, y: 1000, w: 1400, h: 900 };
    expect(cameraRevealing({ x: 0, y: 0, zoom: 0.3 }, rect, AREA)).toEqual({
      x: 2000 - 28,
      y: 1000 - 28,
      zoom: 1,
    });
  });

  test('卡露在视口里的部分占它多大', () => {
    expect(visibleShareOf(HOME, { x: 100, y: 100, w: 200, h: 100 }, AREA)).toBe(1);
    expect(visibleShareOf(HOME, { x: 900, y: 100, w: 200, h: 100 }, AREA)).toBe(0.5);
    expect(visibleShareOf(HOME, { x: 2000, y: 100, w: 200, h: 100 }, AREA)).toBe(0);
  });
});

describe('框住几张卡的镜头（需求 0191）', () => {
  test('没有卡：没有镜头', () => {
    expect(cameraFitting([], AREA)).toBeUndefined();
  });

  test('一张小卡：不放大，100% 摆在正中', () => {
    expect(cameraFitting([{ x: 100, y: 100, w: 200, h: 100 }], AREA)).toEqual({
      x: 200 - 500,
      y: 150 - 300,
      zoom: 1,
    });
  });

  test('几张卡铺得比画布区大：缩到正好框住、四边留 48 像素，按较紧的那条边算', () => {
    const rects = [
      { x: 0, y: 0, w: 400, h: 200 },
      { x: 1600, y: 300, w: 400, h: 200 },
    ];
    const camera = cameraFitting(rects, AREA);
    // 宽 2000 要放进 1000 - 96 = 904；高 500 放进 600 - 96 = 504，宽更紧
    expect(camera?.zoom).toBeCloseTo(904 / 2000, 6);
    expect(camera?.x).toBeCloseTo(1000 - 500 / (904 / 2000), 6);
  });

  test('铺得太大也不小于 10%', () => {
    expect(cameraFitting([{ x: 0, y: 0, w: 100_000, h: 100 }], AREA)?.zoom).toBe(0.1);
  });
});

describe('让眼前这一块的中心对着一点（需求 0191：小地图上点空处、按住拖）', () => {
  test('缩放不变，画布区正中就是那一点', () => {
    const area = { width: 800, height: 600 };
    const camera = cameraCenteredOn({ x: 7, y: 9, zoom: 0.5 }, { x: 1000, y: 400 }, area);
    expect(camera).toEqual({ x: 200, y: -200, zoom: 0.5 });
    // 画布区正中在世界里：镜头左上角 + 半个画布区 ÷ 缩放
    expect(camera.x + area.width / 2 / camera.zoom).toBe(1000);
    expect(camera.y + area.height / 2 / camera.zoom).toBe(400);
  });
});

describe('镜头飞过去：每帧怎么插、飞多久（需求 0189、0190）', () => {
  const area = { width: 1200, height: 900 };

  test('easeInOutCubic：起点 0、中点 0.5、终点 1，两头慢', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 5);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.1)).toBeLessThan(0.1);
    expect(easeInOutCubic(0.9)).toBeGreaterThan(0.9);
  });

  test('飞多久：320 毫秒起，越远越长，最长 560 毫秒', () => {
    const home = { x: 0, y: 0, zoom: 1 };
    expect(flightDurationOf(home, home, area)).toBe(320);
    expect(flightDurationOf(home, { x: 1200, y: 900, zoom: 1 }, area)).toBeCloseTo(440, 0);
    expect(flightDurationOf(home, { x: 50_000, y: 0, zoom: 1 }, area)).toBe(560);
  });

  test('缩放按对数插：从 25% 飞回 100%，一半时是 50%（每一段缩的倍数一样），不是线性的 62.5%', () => {
    const from = { x: 0, y: 0, zoom: 0.25 };
    const to = { x: 0, y: 0, zoom: 1 };
    expect(cameraBetween({ from, to, area }, 0.5).zoom).toBeCloseTo(0.5, 9);
  });

  test('位置按画布区正中对着的世界点插：一半时正中对着两头正中的中点', () => {
    const from = { x: 0, y: 0, zoom: 0.25 };
    const to = { x: 4000, y: 2000, zoom: 1 };
    const half = cameraBetween({ from, to, area }, 0.5);
    // 起点正中对着 (2400, 1800)，终点正中对着 (4600, 2450)
    expect(half.x + area.width / 2 / half.zoom).toBeCloseTo(3500, 6);
    expect(half.y + area.height / 2 / half.zoom).toBeCloseTo(2125, 6);
  });

  test('两头原样给出起点、终点（不带浮点误差）', () => {
    const from = { x: 13, y: -7, zoom: 0.3 };
    const to = { x: 400, y: 200, zoom: 1 };
    expect(cameraBetween({ from, to, area }, 0)).toBe(from);
    expect(cameraBetween({ from, to, area }, 1)).toBe(to);
  });
});

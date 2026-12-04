import { GRID_ROWS, MIN_CARD_SIZE, type GridSize } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  VISIBLE_COLS,
  isFree,
  type GridCell,
  type GridRect,
  type ResizeEdge,
  type ScrollView,
} from './grid.ts';
import {
  clampResize,
  detachedTabRect,
  placeNewCard,
  scrollCanvasColumnCount,
} from './placement.ts';

const FULL_VIEW: ScrollView = { firstCol: 0, colCount: VISIBLE_COLS };
/** 固定的卡按屏幕坐标摆，右边最远到画布区的最右列；普通卡往右无限延伸。 */
const SCREEN_RIGHT_LIMIT = VISIBLE_COLS;
/** 性质测试里随机取的那一屏最窄多少列。 */
const MIN_VIEW_COLS = 8;

describe('scrollCanvasColumnCount', () => {
  test('最右边的卡比这一屏更靠右时，按那张卡的右边再多出一屏', () => {
    const rects = [{ col: 40, row: 0, w: 10, h: 4 }];
    expect(scrollCanvasColumnCount(rects, FULL_VIEW)).toBe(50 + VISIBLE_COLS);
  });

  test('这一屏比所有卡都靠右时，按这一屏的右边再多出一屏', () => {
    const rects = [{ col: 0, row: 0, w: 5, h: 4 }];
    const view = { firstCol: 100, colCount: 24 };
    expect(scrollCanvasColumnCount(rects, view)).toBe(124 + VISIBLE_COLS);
  });

  test('没有卡时就是这一屏再多出一屏', () => {
    expect(scrollCanvasColumnCount([], FULL_VIEW)).toBe(VISIBLE_COLS * 2);
  });
});

describe('placeNewCard', () => {
  const preferred = { w: 8, h: 6 };

  test('没有右键格子、这一屏空着时，放在这一屏的左上角', () => {
    const view = { firstCol: 10, colCount: 24 };
    expect(placeNewCard({ preferred, others: [], view })).toEqual({
      col: 10,
      row: 0,
      w: 8,
      h: 6,
    });
  });

  test('这一屏里有几处空位时，取面积最大的那处', () => {
    const others = [
      { col: 0, row: 0, w: 4, h: 16 },
      { col: 10, row: 0, w: 12, h: 16 },
    ];
    const rect = placeNewCard({ preferred: { w: 10, h: 8 }, others, view: FULL_VIEW });
    expect(rect).toEqual({ col: 22, row: 0, w: 10, h: 8 });
  });

  test('空位正好是想要大小的一半时算够大，就放在那', () => {
    const others = [
      { col: 0, row: 0, w: 24, h: 16 },
      { col: 24, row: 6, w: 8, h: 10 },
    ];
    const rect = placeNewCard({ preferred: { w: 16, h: 12 }, others, view: FULL_VIEW });
    expect(rect).toEqual({ col: 24, row: 0, w: 8, h: 6 });
  });

  test('空位比想要的一半还矮时不算够大，接在最右边那张卡后面', () => {
    const others = [
      { col: 0, row: 0, w: 24, h: 16 },
      { col: 24, row: 5, w: 8, h: 11 },
    ];
    const rect = placeNewCard({ preferred: { w: 16, h: 12 }, others, view: FULL_VIEW });
    expect(rect).toEqual({ col: 32, row: 0, w: 16, h: 12 });
  });

  test('这一屏里没有够大的空位时，不去用屏幕外的空位，接在最右边那张卡后面', () => {
    const others = [
      { col: 0, row: 0, w: 25, h: 16 },
      { col: 50, row: 0, w: 6, h: 4 },
    ];
    const rect = placeNewCard({ preferred: { w: 16, h: 12 }, others, view: FULL_VIEW });
    expect(rect).toEqual({ col: 56, row: 0, w: 16, h: 12 });
  });
});

describe('clampResize', () => {
  const original = { col: 4, row: 4, w: 6, h: 4 };

  function resize(edge: ResizeEdge, target: GridCell, others: readonly GridRect[] = []): GridRect {
    return clampResize({ original, edge, target, others, rightLimit: Infinity });
  }

  test('拖右边往外伸时，伸到想要的位置', () => {
    expect(resize('e', { col: 15, row: 0 })).toEqual({ col: 4, row: 4, w: 11, h: 4 });
  });

  test('拖右边碰到同几行里的邻居就停', () => {
    const others = [{ col: 12, row: 6, w: 4, h: 4 }];
    expect(resize('e', { col: 15, row: 0 }, others)).toEqual({ col: 4, row: 4, w: 8, h: 4 });
  });

  test('不在同几行里的邻居挡不住右边', () => {
    const others = [{ col: 12, row: 10, w: 4, h: 4 }];
    expect(resize('e', { col: 15, row: 0 }, others)).toEqual({ col: 4, row: 4, w: 11, h: 4 });
  });

  test('有右边界时拖右边不越过它', () => {
    const rect = clampResize({
      original,
      edge: 'e',
      target: { col: 40, row: 0 },
      others: [],
      rightLimit: SCREEN_RIGHT_LIMIT,
    });
    expect(rect).toEqual({ col: 4, row: 4, w: SCREEN_RIGHT_LIMIT - 4, h: 4 });
  });

  test('拖右边往里缩时，最窄缩到最小宽度', () => {
    expect(resize('e', { col: 5, row: 0 })).toEqual({ col: 4, row: 4, w: MIN_CARD_SIZE.w, h: 4 });
  });

  test('拖左边往外伸时，碰到画布左边就停', () => {
    expect(resize('w', { col: -5, row: 0 })).toEqual({ col: 0, row: 4, w: 10, h: 4 });
  });

  test('拖左边碰到同几行里的邻居就停', () => {
    const others = [{ col: 0, row: 0, w: 2, h: 6 }];
    expect(resize('w', { col: 0, row: 0 }, others)).toEqual({ col: 2, row: 4, w: 8, h: 4 });
  });

  test('拖左边往里缩时，最窄缩到最小宽度', () => {
    expect(resize('w', { col: 9, row: 0 })).toEqual({ col: 6, row: 4, w: MIN_CARD_SIZE.w, h: 4 });
  });

  test('拖下边往外伸时，碰到画布底边就停', () => {
    expect(resize('s', { col: 0, row: 20 })).toEqual({ col: 4, row: 4, w: 6, h: GRID_ROWS - 4 });
  });

  test('拖下边碰到同几列里的邻居就停', () => {
    const others = [{ col: 8, row: 11, w: 4, h: 3 }];
    expect(resize('s', { col: 0, row: 14 }, others)).toEqual({ col: 4, row: 4, w: 6, h: 7 });
  });

  test('拖上边往外伸时，碰到画布上边就停', () => {
    expect(resize('n', { col: 0, row: -3 })).toEqual({ col: 4, row: 0, w: 6, h: 8 });
  });

  test('拖上边碰到同几列里的邻居就停', () => {
    const others = [{ col: 0, row: 0, w: 6, h: 2 }];
    expect(resize('n', { col: 0, row: 0 }, others)).toEqual({ col: 4, row: 2, w: 6, h: 6 });
  });

  test('拖上边往里缩时，最矮缩到最小高度', () => {
    expect(resize('n', { col: 0, row: 7 })).toEqual({ col: 4, row: 5, w: 6, h: MIN_CARD_SIZE.h });
  });

  test('拖右下角时两个方向一起伸', () => {
    expect(resize('se', { col: 14, row: 12 })).toEqual({ col: 4, row: 4, w: 10, h: 8 });
  });

  test('拖左上角时两个方向一起伸', () => {
    expect(resize('nw', { col: 0, row: 0 })).toEqual({ col: 0, row: 0, w: 10, h: 8 });
  });

  test('拖角时先竖后横停得离想要的更近，就用先竖后横的结果', () => {
    const corner = { col: 0, row: 0, w: 4, h: 4 };
    const others = [{ col: 8, row: 6, w: 4, h: 4 }];
    const rect = clampResize({
      original: corner,
      edge: 'se',
      target: { col: 10, row: 10 },
      others,
      rightLimit: Infinity,
    });
    expect(rect).toEqual({ col: 0, row: 0, w: 8, h: 10 });
  });

  test('拖角时先横后竖停得离想要的更近，就用先横后竖的结果', () => {
    const corner = { col: 0, row: 0, w: 4, h: 4 };
    const others = [{ col: 6, row: 8, w: 4, h: 4 }];
    const rect = clampResize({
      original: corner,
      edge: 'se',
      target: { col: 10, row: 10 },
      others,
      rightLimit: Infinity,
    });
    expect(rect).toEqual({ col: 0, row: 0, w: 10, h: 8 });
  });
});

describe('detachedTabRect', () => {
  const preferred = { w: 8, h: 6 };

  test('落点空着时按想要的大小放', () => {
    const rect = detachedTabRect({ cell: { col: 3, row: 2 }, preferred, others: [] });
    expect(rect).toEqual({ col: 3, row: 2, w: 8, h: 6 });
  });

  test('落点右边有邻居时，变窄成能放下的最大一块', () => {
    const others = [{ col: 8, row: 0, w: 4, h: 16 }];
    const rect = detachedTabRect({ cell: { col: 3, row: 2 }, preferred, others });
    expect(rect).toEqual({ col: 3, row: 2, w: 5, h: 6 });
  });

  test('落点下边有邻居时，变矮成能放下的最大一块', () => {
    const others = [{ col: 0, row: 6, w: 20, h: 10 }];
    const rect = detachedTabRect({ cell: { col: 3, row: 2 }, preferred, others });
    expect(rect).toEqual({ col: 3, row: 2, w: 8, h: 4 });
  });

  test('落点越出画布时先夹回画布里，贴底边时变矮', () => {
    const rect = detachedTabRect({ cell: { col: -4, row: 15 }, preferred, others: [] });
    expect(rect).toEqual({ col: 0, row: GRID_ROWS - MIN_CARD_SIZE.h, w: 8, h: MIN_CARD_SIZE.h });
  });

  test('落点被占时，在离它一格的那一圈里找第一个放得下的格子', () => {
    const others = [{ col: 0, row: 0, w: 6, h: 16 }];
    const rect = detachedTabRect({ cell: { col: 5, row: 4 }, preferred: MIN_CARD_SIZE, others });
    expect(rect).toEqual({ col: 6, row: 3, w: 4, h: 3 });
  });

  test('离一格的那一圈都放不下时，到离两格的那一圈里找', () => {
    const others = [{ col: 0, row: 0, w: 7, h: 16 }];
    const rect = detachedTabRect({ cell: { col: 5, row: 4 }, preferred: MIN_CARD_SIZE, others });
    expect(rect).toEqual({ col: 7, row: 2, w: 4, h: 3 });
  });

  test('2 格以内都放不下时返回 undefined', () => {
    const others = [{ col: 0, row: 0, w: 30, h: 16 }];
    const rect = detachedTabRect({ cell: { col: 10, row: 5 }, preferred, others });
    expect(rect).toBeUndefined();
  });
});

// ---- 性质测试：随机摆一批不重叠的卡，反复操作，检查整张布局始终放得对 ----

type RandomBetween = (lower: number, upper: number) => number;

const ROUNDS = 60;
const STEPS_PER_ROUND = 20;
const MAX_INITIAL_CARDS = 14;
const LAYOUT_ATTEMPTS_PER_CARD = 4;
const RESIZE_EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const MAX_SCROLL_COL = 64;
const MAX_CARD_W = 12;
const MAX_CARD_H = 8;
const MAX_PREFERRED_W = 20;
const OUTSIDE_MARGIN = 3;

function createRandomBetween(seed: number): RandomBetween {
  // Park–Miller 最小标准生成器：乘积不超过 2^46，用浮点数算也不丢精度
  let state = seed;
  return (lower, upper) => {
    state = (state * 16_807) % 2_147_483_647;
    return lower + (state % (upper - lower + 1));
  };
}

function randomLayout(randomBetween: RandomBetween, maxCol: number): GridRect[] {
  const count = randomBetween(0, MAX_INITIAL_CARDS);
  const rects: GridRect[] = [];
  for (let attempt = 0; attempt < count * LAYOUT_ATTEMPTS_PER_CARD; attempt++) {
    const w = randomBetween(MIN_CARD_SIZE.w, MAX_CARD_W);
    const h = randomBetween(MIN_CARD_SIZE.h, MAX_CARD_H);
    const candidate = {
      col: randomBetween(0, maxCol - w),
      row: randomBetween(0, GRID_ROWS - h),
      w,
      h,
    };
    if (isFree(candidate, rects)) {
      rects.push(candidate);
    }
  }
  return rects;
}

function randomPreferred(randomBetween: RandomBetween): GridSize {
  return {
    w: randomBetween(MIN_CARD_SIZE.w, MAX_PREFERRED_W),
    h: randomBetween(MIN_CARD_SIZE.h, GRID_ROWS),
  };
}

function randomCell(randomBetween: RandomBetween): GridCell {
  return {
    col: randomBetween(-OUTSIDE_MARGIN, MAX_SCROLL_COL + OUTSIDE_MARGIN),
    row: randomBetween(-OUTSIDE_MARGIN, GRID_ROWS + OUTSIDE_MARGIN),
  };
}

/** 布局里放得不对的卡：跟别的卡重叠、越出画布、小于最小尺寸，或右边越过 `rightLimit`。 */
function misplacedCardsOf(layout: readonly GridRect[], rightLimit: number): GridRect[] {
  return layout.filter((rect, index) => {
    const others = layout.filter((_, at) => at !== index);
    const isBigEnough = rect.w >= MIN_CARD_SIZE.w && rect.h >= MIN_CARD_SIZE.h;
    const isWithinLimit = rect.col + rect.w <= rightLimit;
    return !isBigEnough || !isWithinLimit || !isFree(rect, others);
  });
}

function pickCard(
  randomBetween: RandomBetween,
  layout: readonly GridRect[],
): { card: GridRect | undefined; others: GridRect[] } {
  if (layout.length === 0) {
    return { card: undefined, others: [] };
  }
  const index = randomBetween(0, layout.length - 1);
  const card = layout[index];
  const others = layout.filter((_, at) => at !== index);
  return { card, others };
}

function resizeRandomCard(
  randomBetween: RandomBetween,
  layout: readonly GridRect[],
  rightLimit: number,
): GridRect[] {
  const { card, others } = pickCard(randomBetween, layout);
  const edge = RESIZE_EDGES[randomBetween(0, RESIZE_EDGES.length - 1)];
  if (card === undefined || edge === undefined) {
    return [...layout];
  }
  const target = randomCell(randomBetween);
  return [...others, clampResize({ original: card, edge, target, others, rightLimit })];
}

function addRandomNewCard(randomBetween: RandomBetween, layout: readonly GridRect[]): GridRect[] {
  const view = {
    firstCol: randomBetween(0, MAX_SCROLL_COL - VISIBLE_COLS),
    colCount: randomBetween(MIN_VIEW_COLS, VISIBLE_COLS),
  };
  const preferred = randomPreferred(randomBetween);
  return [...layout, placeNewCard({ preferred, others: layout, view })];
}

function addRandomDetachedTab(
  randomBetween: RandomBetween,
  layout: readonly GridRect[],
): GridRect[] {
  const cell = randomCell(randomBetween);
  const placed = detachedTabRect({
    cell,
    preferred: randomPreferred(randomBetween),
    others: layout,
  });
  if (placed === undefined) {
    return [...layout];
  }
  return [...layout, placed];
}

const SCROLL_OPERATIONS = [
  (randomBetween: RandomBetween, layout: readonly GridRect[]) =>
    resizeRandomCard(randomBetween, layout, Infinity),
  addRandomNewCard,
  addRandomDetachedTab,
];

describe('摆放规则的性质', () => {
  test('滚动画布上随机反复缩放、新建、拖出页签，卡片永远不重叠、在画布里、不小于最小尺寸', () => {
    const randomBetween = createRandomBetween(20_261_203);
    for (let round = 0; round < ROUNDS; round++) {
      let layout = randomLayout(randomBetween, MAX_SCROLL_COL);
      for (let step = 0; step < STEPS_PER_ROUND; step++) {
        const operation = SCROLL_OPERATIONS[randomBetween(0, SCROLL_OPERATIONS.length - 1)];
        layout = operation?.(randomBetween, layout) ?? layout;
        expect(misplacedCardsOf(layout, Infinity)).toEqual([]);
      }
    }
  });

  test('有右边界时随机反复缩放，卡片永远不重叠、不越出右边界、不小于最小尺寸', () => {
    const randomBetween = createRandomBetween(42);
    for (let round = 0; round < ROUNDS; round++) {
      let layout = randomLayout(randomBetween, SCREEN_RIGHT_LIMIT);
      for (let step = 0; step < STEPS_PER_ROUND; step++) {
        layout = resizeRandomCard(randomBetween, layout, SCREEN_RIGHT_LIMIT);
        expect(misplacedCardsOf(layout, SCREEN_RIGHT_LIMIT)).toEqual([]);
      }
    }
  });
});

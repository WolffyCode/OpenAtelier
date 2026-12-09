import { CARD_GAP, rectsOverlap, type WorldPoint, type WorldRect } from './world.ts';

// 自动摆的新卡放哪（需求 0186）：永远不盖住别的卡，跟谁都隔一个缝。只有用户自己拖过去才会叠。

/** 右键新建时，点的地方被占了，往外最多找这么远（像素）。 */
const NEAR_REACH_PX = 300;
const BOTH_SIDES = 2;

/** 新卡多大、画布上已有的卡在哪。 */
interface Placing {
  readonly size: { readonly w: number; readonly h: number };
  readonly others: readonly WorldRect[];
}

/** 往外扩 `margin`：跟扩完的框不重叠的卡，离原来的框至少这么远。 */
function grownBy(rect: WorldRect, margin: number): WorldRect {
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    w: rect.w + margin * BOTH_SIDES,
    h: rect.h + margin * BOTH_SIDES,
  };
}

function blockersOf(rect: WorldRect, others: readonly WorldRect[]): WorldRect[] {
  const padded = grownBy(rect, CARD_GAP);
  return others.filter((other) => rectsOverlap(padded, other));
}

/** 这块地方空着：跟谁都不重叠、都隔着一个缝。 */
export function isClearSpot(rect: WorldRect, others: readonly WorldRect[]): boolean {
  return blockersOf(rect, others).length === 0;
}

/** 找空位时往哪边挪。 */
export type SlideSide = 'right' | 'bottom' | 'left' | 'top';

/** 挡路的卡都让开以后，`candidate` 在 `side` 那个方向上该挪到哪：一次跳到挡路的卡后面、隔一个缝。 */
function pastBlockers(
  candidate: WorldRect,
  blockers: readonly WorldRect[],
  side: SlideSide,
): WorldRect {
  if (side === 'right') {
    return {
      ...candidate,
      x: Math.max(...blockers.map((blocker) => blocker.x + blocker.w)) + CARD_GAP,
    };
  }
  if (side === 'bottom') {
    return {
      ...candidate,
      y: Math.max(...blockers.map((blocker) => blocker.y + blocker.h)) + CARD_GAP,
    };
  }
  if (side === 'left') {
    return {
      ...candidate,
      x: Math.min(...blockers.map((blocker) => blocker.x)) - CARD_GAP - candidate.w,
    };
  }
  return {
    ...candidate,
    y: Math.min(...blockers.map((blocker) => blocker.y)) - CARD_GAP - candidate.h,
  };
}

/**
 * 从 `start` 起沿一个方向找空位：挡路的卡跳过去接着找（一次跳到挡路的卡后面），所以接连放的几张卡排成一行或一列；
 * 解开叠住的卡（0194）四个方向都找。
 */
export function slideToClear(
  start: WorldRect,
  others: readonly WorldRect[],
  side: SlideSide,
): WorldRect {
  let candidate = start;
  let blockers = blockersOf(candidate, others);
  while (blockers.length > 0) {
    candidate = pastBlockers(candidate, blockers, side);
    blockers = blockersOf(candidate, others);
  }
  return candidate;
}

/**
 * 放在一张卡的右边（顶边对齐）或下面（左边对齐），隔一个缝；挡路的就沿这个方向接着往后找（⌘D、⇧⌘D）。
 */
export function placeBeside(
  placing: Placing & { readonly source: WorldRect; readonly side: 'right' | 'bottom' },
): WorldRect {
  const { size, others, source, side } = placing;
  const start =
    side === 'right'
      ? { x: source.x + source.w + CARD_GAP, y: source.y, ...size }
      : { x: source.x, y: source.y + source.h + CARD_GAP, ...size };
  return slideToClear(start, others, side);
}

/** 新卡左上角可能落的位置：视口左上角，和每张卡右边、下边隔一个缝的地方，从小到大。 */
function candidateEdges(origin: number, others: readonly WorldRect[], axis: 'x' | 'y'): number[] {
  const edges = others.map((other) =>
    axis === 'x' ? other.x + other.w + CARD_GAP : other.y + other.h + CARD_GAP,
  );
  return [...new Set([origin, ...edges])].toSorted((first, second) => first - second);
}

function isInside(rect: WorldRect, area: WorldRect): boolean {
  const isWithinX = rect.x >= area.x && rect.x + rect.w <= area.x + area.w;
  const isWithinY = rect.y >= area.y && rect.y + rect.h <= area.y + area.h;
  return isWithinX && isWithinY;
}

/**
 * 在眼前这一屏里找够大的空位：先上后下、先左后右，离视口边留一个缝。找不到就接在眼前这条横带上最右边那张卡的右边。
 */
export function placeInView(placing: Placing & { readonly viewport: WorldRect }): WorldRect {
  const { size, others, viewport } = placing;
  const area = grownBy(viewport, -CARD_GAP);
  const xs = candidateEdges(area.x, others, 'x');
  const ys = candidateEdges(area.y, others, 'y');
  for (const y of ys) {
    for (const x of xs) {
      const rect = { x, y, ...size };
      if (isInside(rect, area) && isClearSpot(rect, others)) {
        return rect;
      }
    }
  }
  return slideToClear({ x: area.x, y: area.y, ...size }, others, 'right');
}

function distanceBetween(first: WorldPoint, second: WorldPoint): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

/**
 * 左上角放在 `at`（右键点的地方）；那里被占了，就在 300 像素以内找离它最近的空位；再找不到就照 `at` 放
 * （叠在上面，是用户自己选的位置）。
 */
export function placeNear(placing: Placing & { readonly at: WorldPoint }): WorldRect {
  const { size, others, at } = placing;
  const atPoint = { x: at.x, y: at.y, ...size };
  if (isClearSpot(atPoint, others)) {
    return atPoint;
  }
  const xs = [
    at.x,
    ...others.flatMap((other) => [other.x + other.w + CARD_GAP, other.x - size.w - CARD_GAP]),
  ];
  const ys = [
    at.y,
    ...others.flatMap((other) => [other.y + other.h + CARD_GAP, other.y - size.h - CARD_GAP]),
  ];
  const [nearest] = xs
    .flatMap((x) => ys.map((y) => ({ x, y, ...size })))
    .filter((rect) => distanceBetween(rect, at) <= NEAR_REACH_PX && isClearSpot(rect, others))
    .toSorted((first, second) => distanceBetween(first, at) - distanceBetween(second, at));
  return nearest ?? atPoint;
}

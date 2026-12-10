import { CARD_GAP, type WorldRect } from './world.ts';

// 对齐参考线（需求 0192，设计第 3.7 节）：拖卡、改大小时跟眼前这一屏里别的卡比，屏幕 8 像素以内就吸上。
// 左边对左边、右边对右边、左边对右边（贴齐）、中线对中线，还有「跟邻居留 12 像素缝」；上下同理。每个方向最多吸一条。
// 阈值照 tldraw、Excalidraw、OpenCove（都是 8）。

/** 吸附的阈值（屏幕像素）：换成世界坐标要除以缩放。 */
export const SNAP_SCREEN_PX = 8;
// 留缝吸附只跟这么近的邻居比（世界像素）：隔得远的两张卡之间吸出 12 像素缝没有意义
const GAP_NEIGHBOR_REACH = 160;
const HALF = 2;

/** 矩形的一条边或一条中线。 */
export type SnapEdge = 'left' | 'right' | 'centerX' | 'top' | 'bottom' | 'centerY';

/** 挪卡：六条都吸。改大小时只给被拖的那几条边。 */
export const MOVE_SNAP_EDGES: ReadonlySet<SnapEdge> = new Set<SnapEdge>([
  'left',
  'right',
  'centerX',
  'top',
  'bottom',
  'centerY',
]);

/** 一条参考线（世界坐标）：对齐的是一条贯穿两张卡的线，留缝的是两张卡之间那一小段，旁边标着缝宽。 */
export interface SnapGuide {
  readonly kind: 'align' | 'gap';
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
}

/** 吸完的结果：矩形挪了多少（世界像素），画哪几条线。 */
export interface SnapResult {
  readonly offset: { readonly x: number; readonly y: number };
  readonly guides: readonly SnapGuide[];
}

type SnapKind = 'align' | 'center' | 'gap';

/** 一个方向上吸中的那一条：挪多少、吸到谁、怎么吸的、是矩形的哪一边（留缝时用来定那一小段从哪到哪）。 */
interface AxisSnap {
  readonly delta: number;
  readonly other: WorldRect;
  readonly kind: SnapKind;
  readonly isStartSide: boolean;
}

/** 一条轴上的一段：起点和长度。 */
interface Span {
  readonly start: number;
  readonly length: number;
}

function endOf(span: Span): number {
  return span.start + span.length;
}

function middleOf(span: Span): number {
  return span.start + span.length / HALF;
}

/** 一条轴上的三样（起边、终边、中线）各对应矩形的哪条边。 */
interface AxisEdgeNames {
  readonly start: SnapEdge;
  readonly end: SnapEdge;
  readonly center: SnapEdge;
}

const HORIZONTAL_EDGES: AxisEdgeNames = { start: 'left', end: 'right', center: 'centerX' };
const VERTICAL_EDGES: AxisEdgeNames = { start: 'top', end: 'bottom', center: 'centerY' };

/** 两块矩形在另一条轴上挨得够不够近：够近才比留缝。 */
function isNeighbor(moving: Span, other: Span): boolean {
  return (
    moving.start < endOf(other) + GAP_NEIGHBOR_REACH &&
    other.start < endOf(moving) + GAP_NEIGHBOR_REACH
  );
}

/** 一条轴上的一段，连同它在另一条轴上占的那一段。 */
interface AxisView {
  readonly along: Span;
  readonly across: Span;
}

/** 一个吸附候选：拖着的那条边在 `from`，吸到 `to`。 */
interface Candidate extends Omit<AxisSnap, 'delta'> {
  readonly from: number;
  readonly to: number;
}

/** 拖着的矩形跟一张别的卡在一条轴上有哪些候选：边对边、边贴边、留缝（够近才比）、中线对中线。 */
function candidatesAgainst(
  moving: AxisView,
  other: AxisView & { readonly rect: WorldRect },
  wanted: { readonly edges: ReadonlySet<SnapEdge>; readonly names: AxisEdgeNames },
): Candidate[] {
  const { edges, names } = wanted;
  const isNear = isNeighbor(moving.across, other.across);
  const start = moving.along.start;
  const end = endOf(moving.along);
  const base = { other: other.rect };
  const candidates: Candidate[] = [];
  if (edges.has(names.start)) {
    const side = { ...base, isStartSide: true };
    candidates.push({ ...side, kind: 'align', from: start, to: other.along.start });
    candidates.push({ ...side, kind: 'align', from: start, to: endOf(other.along) });
    if (isNear) {
      candidates.push({ ...side, kind: 'gap', from: start, to: endOf(other.along) + CARD_GAP });
    }
  }
  if (edges.has(names.end)) {
    const side = { ...base, isStartSide: false };
    candidates.push({ ...side, kind: 'align', from: end, to: endOf(other.along) });
    candidates.push({ ...side, kind: 'align', from: end, to: other.along.start });
    if (isNear) {
      candidates.push({ ...side, kind: 'gap', from: end, to: other.along.start - CARD_GAP });
    }
  }
  if (edges.has(names.center)) {
    const center = { from: middleOf(moving.along), to: middleOf(other.along) };
    candidates.push({ ...base, ...center, kind: 'center', isStartSide: true });
  }
  return candidates;
}

/** 一条轴上吸哪一条：所有候选里挪得最少、又在阈值以内的那一条；没有就是 `undefined`。 */
function snapAxis(
  moving: AxisView,
  others: readonly (AxisView & { readonly rect: WorldRect })[],
  rule: {
    readonly edges: ReadonlySet<SnapEdge>;
    readonly names: AxisEdgeNames;
    readonly threshold: number;
  },
): AxisSnap | undefined {
  let best: AxisSnap | undefined;
  for (const other of others) {
    for (const { from, to, ...candidate } of candidatesAgainst(moving, other, rule)) {
      const delta = to - from;
      const isCloser = best === undefined || Math.abs(delta) < Math.abs(best.delta);
      if (Math.abs(delta) <= rule.threshold && isCloser) {
        best = { ...candidate, delta };
      }
    }
  }
  return best;
}

function horizontalOf(rect: WorldRect): AxisView {
  return { along: { start: rect.x, length: rect.w }, across: { start: rect.y, length: rect.h } };
}

function verticalOf(rect: WorldRect): AxisView {
  return { along: { start: rect.y, length: rect.h }, across: { start: rect.x, length: rect.w } };
}

/** 吸完以后那条线在哪一条轴上的位置：对齐的线贯穿两张卡，留缝的是两张卡之间那一小段。 */
function guideAlong(snapped: Span, snap: AxisSnap): number {
  if (snap.kind === 'center') {
    return middleOf(snapped);
  }
  return snap.isStartSide ? snapped.start : endOf(snapped);
}

/** 横着那条轴吸中以后画的线（竖线，或者横着的一小段缝）。 */
function horizontalGuide(snapped: WorldRect, snap: AxisSnap): SnapGuide {
  const { other } = snap;
  if (snap.kind === 'gap') {
    // 两张卡上下有重叠就画在重叠那一段的正中；没重叠（另一条轴上隔着、但在 160 以内）就画在拖着的那张卡的中线上，
    // 不然那一小段落在两张卡之间的空处，跟哪张都不挨着
    const overlapTop = Math.max(snapped.y, other.y);
    const overlapBottom = Math.min(snapped.y + snapped.h, other.y + other.h);
    const y =
      overlapTop < overlapBottom
        ? (overlapTop + overlapBottom) / HALF
        : snapped.y + snapped.h / HALF;
    const fromX = snap.isStartSide ? other.x + other.w : snapped.x + snapped.w;
    const toX = snap.isStartSide ? snapped.x : other.x;
    return { kind: 'gap', from: { x: fromX, y }, to: { x: toX, y } };
  }
  const x = guideAlong({ start: snapped.x, length: snapped.w }, snap);
  return {
    kind: 'align',
    from: { x, y: Math.min(snapped.y, other.y) },
    to: { x, y: Math.max(snapped.y + snapped.h, other.y + other.h) },
  };
}

/** 竖着那条轴吸中以后画的线（横线，或者竖着的一小段缝）。 */
function verticalGuide(snapped: WorldRect, snap: AxisSnap): SnapGuide {
  const flipped = horizontalGuide(
    { x: snapped.y, y: snapped.x, w: snapped.h, h: snapped.w },
    { ...snap, other: { x: snap.other.y, y: snap.other.x, w: snap.other.h, h: snap.other.w } },
  );
  return {
    kind: flipped.kind,
    from: { x: flipped.from.y, y: flipped.from.x },
    to: { x: flipped.to.y, y: flipped.to.x },
  };
}

/**
 * 把拖着的矩形吸到眼前别的卡上（需求 0192）。`threshold` 是世界像素（屏幕 {@link SNAP_SCREEN_PX} 除以缩放），
 * `edges` 是哪几条边在跟着指针动；横竖两个方向各自最多吸一条。返回矩形要挪多少、画哪几条线；什么都没吸上时
 * 挪 0、不画线。
 */
export function snapRect(
  moving: WorldRect,
  others: readonly WorldRect[],
  rule: { readonly threshold: number; readonly edges: ReadonlySet<SnapEdge> },
): SnapResult {
  const { threshold, edges } = rule;
  const snapX = snapAxis(
    horizontalOf(moving),
    others.map((rect) => ({ rect, ...horizontalOf(rect) })),
    { threshold, edges, names: HORIZONTAL_EDGES },
  );
  const snapY = snapAxis(
    verticalOf(moving),
    others.map((rect) => ({ rect, ...verticalOf(rect) })),
    { threshold, edges, names: VERTICAL_EDGES },
  );
  const offset = { x: snapX?.delta ?? 0, y: snapY?.delta ?? 0 };
  const snapped = { ...moving, x: moving.x + offset.x, y: moving.y + offset.y };
  const guides = [
    ...(snapX === undefined ? [] : [horizontalGuide(snapped, snapX)]),
    ...(snapY === undefined ? [] : [verticalGuide(snapped, snapY)]),
  ];
  return { offset, guides };
}

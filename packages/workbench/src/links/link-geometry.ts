// 联动连线的几何（照效果稿第二版）：从来源卡朝着目标卡的那条边出发，平着（或竖着）扎进目标卡，箭头指着目标卡

/** 画布区里的一块，像素，原点是画布区左上角。 */
export interface AreaBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** 画布区里的一个点。 */
export interface AreaPoint {
  readonly x: number;
  readonly y: number;
}

/** 一条线怎么画：起点（画个小圆点）、虚线的路径、箭头的路径、标签放在哪。 */
export interface LinkShape {
  readonly start: AreaPoint;
  readonly curve: string;
  readonly head: string;
  readonly label: AreaPoint;
}

/** 同一张卡出发、指向同一张卡的第几条线：几条线错开。 */
export interface LinkStagger {
  readonly outIndex: number;
  readonly inIndex: number;
}

const ARROW_LENGTH = 12;
const ARROW_HALF_WIDTH = 6;
const ARROW_NOTCH = 3;
// 箭头尖落在目标卡侧边、标题栏下面一点；几条线之间错开的距离
const EDGE_OFFSET = 44;
const STAGGER = 18;
const BOTTOM_MARGIN = 20;
const MIN_BEND = 36;
const HALF = 2;
const LABEL_AT = 0.72;
const TOUCH_SLACK = 1;
// 三次贝塞尔中间两个控制点的权重系数
const CUBIC_MIDDLE = 3;

function edgeOffset(box: AreaBox, index: number): number {
  return Math.min(EDGE_OFFSET + index * STAGGER, box.bottom - box.top - BOTTOM_MARGIN);
}

function pointOnCurve(
  points: readonly [AreaPoint, AreaPoint, AreaPoint, AreaPoint],
  t: number,
): AreaPoint {
  const [p0, p1, p2, p3] = points;
  const u = 1 - t;
  const weights = [
    u * u * u,
    CUBIC_MIDDLE * u * u * t,
    CUBIC_MIDDLE * u * t * t,
    t * t * t,
  ] as const;
  return {
    x: weights[0] * p0.x + weights[1] * p1.x + weights[2] * p2.x + weights[3] * p3.x,
    y: weights[0] * p0.y + weights[1] * p1.y + weights[2] * p2.y + weights[3] * p3.y,
  };
}

interface Endpoints {
  readonly start: AreaPoint;
  readonly tip: AreaPoint;
  readonly unit: AreaPoint;
}

// 目标卡在左右两边就从侧边平着连，否则（正上方、正下方）竖着连
function endpointsOf(from: AreaBox, to: AreaBox, stagger: LinkStagger): Endpoints {
  const isRight = to.left >= from.right - TOUCH_SLACK;
  const isLeft = to.right <= from.left + TOUCH_SLACK;
  if (isRight || isLeft) {
    return {
      start: {
        x: isRight ? from.right : from.left,
        y: from.top + edgeOffset(from, stagger.outIndex),
      },
      tip: { x: isRight ? to.left : to.right, y: to.top + edgeOffset(to, stagger.inIndex) },
      unit: { x: isRight ? 1 : -1, y: 0 },
    };
  }
  const isDown = to.top >= from.bottom - TOUCH_SLACK;
  const overlapMiddle = (Math.max(from.left, to.left) + Math.min(from.right, to.right)) / HALF;
  const x = overlapMiddle + (stagger.outIndex + stagger.inIndex) * STAGGER;
  return {
    start: { x, y: isDown ? from.bottom : from.top },
    tip: { x, y: isDown ? to.top : to.bottom },
    unit: { x: 0, y: isDown ? 1 : -1 },
  };
}

function along(point: AreaPoint, unit: AreaPoint, distance: number): AreaPoint {
  return { x: point.x + unit.x * distance, y: point.y + unit.y * distance };
}

/** 从来源卡连到目标卡的线。两张卡都用画布区里的像素框。 */
export function linkShape(from: AreaBox, to: AreaBox, stagger: LinkStagger): LinkShape {
  const { start, tip, unit } = endpointsOf(from, to, stagger);
  const end = along(tip, unit, -(ARROW_LENGTH - ARROW_NOTCH));
  const span = Math.abs(unit.x === 0 ? end.y - start.y : end.x - start.x);
  const bend = Math.max(MIN_BEND, span / HALF);
  const control1 = along(start, unit, bend);
  const control2 = along(end, unit, -bend);
  const back = along(tip, unit, -ARROW_LENGTH);
  const sideA = { x: back.x - unit.y * ARROW_HALF_WIDTH, y: back.y + unit.x * ARROW_HALF_WIDTH };
  const sideB = { x: back.x + unit.y * ARROW_HALF_WIDTH, y: back.y - unit.x * ARROW_HALF_WIDTH };
  return {
    start,
    curve: `M${start.x} ${start.y} C${control1.x} ${control1.y} ${control2.x} ${control2.y} ${end.x} ${end.y}`,
    head: `M${tip.x} ${tip.y} L${sideA.x} ${sideA.y} L${end.x} ${end.y} L${sideB.x} ${sideB.y} Z`,
    label: pointOnCurve([start, control1, control2, end], LABEL_AT),
  };
}

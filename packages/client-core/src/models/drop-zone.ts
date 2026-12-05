import type { CardId } from '@openatelier/sdk';
import type { InsertSide } from '../layout/insert-beside.ts';
import type { CardStatus } from './canvas-state.ts';

// 拖整张卡、拖页签时，指针落在哪个区就做哪件事：插到一张卡的缝里、并进去、落在空白处（需求 0013、0014）。
// 只认几何，单位是像素；界面把模型里的卡换算成像素框交给这里。

/** 画布区里的一点。 */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** 像素框：左、上、宽、高。 */
interface PixelBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 一张能被指针碰到的卡：在它那一层里占的像素框，标题栏多高。 */
export interface ZoneTarget {
  readonly id: CardId;
  readonly layer: CardStatus;
  /**
   * 普通卡按滚动画布算，固定卡、悬浮卡按画布区算。占网格的卡给整格的框（含四周半个缝），
   * 两张挨着的卡的框正好接上，缝左右各归一边。
   */
  readonly box: PixelBox;
  /** 从框的上边往下多高是标题栏。 */
  readonly headerHeight: number;
  /** 有没有下边那道缝：下面放得下被拖的东西才有。 */
  readonly hasBottomSeam: boolean;
}

/**
 * 指针落在的区。落在卡上的区带着指针在不在那张卡的标题栏上：拖页签并进去时，在标题栏上就按页签中线插到那里；
 * 在自己的卡的标题栏上就是调顺序。
 */
export type DropZone =
  | { readonly kind: 'merge'; readonly cardId: CardId; readonly isOnHeader: boolean }
  | {
      readonly kind: 'insert';
      readonly cardId: CardId;
      readonly side: InsertSide;
      readonly isOnHeader: boolean;
    }
  | { readonly kind: 'empty' }
  | { readonly kind: 'outside' };

/** 缝的感应范围，像素。 */
export interface SeamReach {
  /** 左右两道竖缝往卡里的感应带：框宽的这个比例，夹在 `sideMin`、`sideMax` 之间。 */
  readonly sideRatio: number;
  readonly sideMin: number;
  readonly sideMax: number;
  /**
   * 上下两道横缝只认缝本身，往卡里这么深：拖的时候按着标题栏，横着拖时指针一直贴着这一排卡的上边走，
   * 上下的感应一宽，横着拖就会被当成插到上面。
   */
  readonly lineDepth: number;
  /** 框外多远以内还算这张卡：两张卡中间空着一两格，照样算缝。 */
  readonly outside: number;
  /** 换区要越过多远才算：停在分界上不会来回跳。 */
  readonly hysteresis: number;
}

/** {@link dropZoneAt} 的输入。 */
export interface ZoneSearch {
  /** 指针在画布区里的位置。 */
  readonly pointer: Point;
  readonly areaSize: { readonly width: number; readonly height: number };
  /** 滚动画布此刻滚了多少像素：普通卡的框要减掉它才是画布区里的位置。 */
  readonly scrollLeft: number;
  /** 被拖的东西在哪一层。拖页签按普通层算：拖出来的新卡是普通卡。 */
  readonly layer: CardStatus;
  /**
   * 被拖的东西以外的卡，按它们此刻画在哪（插入预览让开以后就按让开以后的位置）：区跟眼睛看到的一致。
   * 同一层里排在后面的画在上面。
   */
  readonly targets: readonly ZoneTarget[];
  /**
   * 已经让出来的空位（跟它那一层的 `targets` 同一套坐标）：指针在这个框里就一直是 `zone`，不会因为让开的卡
   * 原来在这里就变成并进那张卡（需求 0014）。上层的固定卡、悬浮卡仍然优先。
   */
  readonly hold?:
    { readonly box: PixelBox; readonly layer: CardStatus; readonly zone: DropZone } | undefined;
  readonly reach: SeamReach;
}

const HALF = 2;

/** 从上到下：上层盖住下层。 */
const LAYERS_FROM_TOP: readonly CardStatus[] = ['floating', 'pinned', 'normal'];

function contains(box: PixelBox, x: number, y: number): boolean {
  return x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height;
}

/** 框换到画布区里：普通卡跟着滚动，减掉滚动的距离。 */
function inArea(box: PixelBox, layer: CardStatus, scrollLeft: number): PixelBox {
  return layer === 'normal' ? { ...box, left: box.left - scrollLeft } : box;
}

/** 点到框的距离，在框里是 0。 */
function distanceTo(box: PixelBox, point: Point): number {
  const dx = Math.max(box.left - point.x, 0, point.x - (box.left + box.width));
  const dy = Math.max(box.top - point.y, 0, point.y - (box.top + box.height));
  return Math.hypot(dx, dy);
}

function isOnHeaderOf(box: PixelBox, target: ZoneTarget, point: Point): boolean {
  return contains({ ...box, height: target.headerHeight }, point.x, point.y);
}

/** 指针靠近的那张卡，和它此刻在画布区里的框。 */
interface NearCard {
  readonly target: ZoneTarget;
  readonly box: PixelBox;
}

/** 上一次在同一张卡上：用来做迟滞。 */
function previousOn(cardId: CardId, previous: DropZone | undefined): DropZone | undefined {
  return previous !== undefined && 'cardId' in previous && previous.cardId === cardId
    ? previous
    : undefined;
}

/**
 * 指针在一张普通卡的哪道缝上：每道缝按「离边多深 / 感应带多宽」算，最小的那道；都不在就是 `undefined`。
 * 上一次就在这道缝上，它的感应带放宽 `hysteresis`；上一次在合并区，各道缝收窄 `hysteresis`。
 */
function seamAt(
  near: NearCard,
  search: ZoneSearch,
  before: DropZone | undefined,
): InsertSide | undefined {
  const { box, target } = near;
  const { pointer, reach } = search;
  const side = Math.min(Math.max(box.width * reach.sideRatio, reach.sideMin), reach.sideMax);
  const depths: readonly (readonly [InsertSide, number, number])[] = [
    ['left', pointer.x - box.left, side],
    ['right', box.left + box.width - pointer.x, side],
    ['top', pointer.y - box.top, reach.lineDepth],
    ['bottom', box.top + box.height - pointer.y, reach.lineDepth],
  ];
  const widen = (seam: InsertSide): number => {
    if (before?.kind === 'merge') {
      return -reach.hysteresis;
    }
    return before?.kind === 'insert' && before.side === seam ? reach.hysteresis : 0;
  };
  const hits = depths
    .filter(([seam]) => seam !== 'bottom' || target.hasBottomSeam)
    .map(([seam, depth, band]) => [seam, depth / (band + widen(seam))] as const)
    .filter(([, ratio]) => ratio < 1)
    .toSorted((first, second) => first[1] - second[1]);
  return hits[0]?.[0];
}

/** 上层（固定、悬浮）的卡：指针在框里就是整张合并。 */
function zoneOnUpperLayer(search: ZoneSearch): DropZone | undefined {
  const { x, y } = search.pointer;
  for (const layer of LAYERS_FROM_TOP.filter((each) => each !== 'normal')) {
    const hit = search.targets
      .filter((target) => target.layer === layer)
      .toReversed()
      .find((target) => contains(target.box, x, y));
    if (hit !== undefined) {
      return {
        kind: 'merge',
        cardId: hit.id,
        isOnHeader: isOnHeaderOf(hit.box, hit, search.pointer),
      };
    }
  }
  return undefined;
}

/** 离指针最近、在感应范围里的普通卡；上一次碰到的那张多给 `hysteresis` 的余量，压得住隔壁。 */
function nearestNormal(search: ZoneSearch, previous: DropZone | undefined): NearCard | undefined {
  const previousId = previous !== undefined && 'cardId' in previous ? previous.cardId : undefined;
  let nearest: { target: ZoneTarget; box: PixelBox; distance: number } | undefined;
  for (const target of search.targets.filter((each) => each.layer === 'normal')) {
    const box = inArea(target.box, 'normal', search.scrollLeft);
    const bonus = target.id === previousId ? search.reach.hysteresis : 0;
    const distance = distanceTo(box, search.pointer) - bonus;
    if (
      distance <= search.reach.outside &&
      (nearest === undefined || distance < nearest.distance)
    ) {
      nearest = { target, box, distance };
    }
  }
  return nearest;
}

/** 指针在已经让出来的空位里时一直是那个区。 */
function heldZone(search: ZoneSearch): DropZone | undefined {
  const { hold } = search;
  if (hold === undefined) {
    return undefined;
  }
  const box = inArea(hold.box, hold.layer, search.scrollLeft);
  return contains(box, search.pointer.x, search.pointer.y) ? hold.zone : undefined;
}

/** 普通层：拖普通卡、页签时按缝和卡身分插入、合并；拖固定卡、悬浮卡时普通卡只认标题栏。 */
function zoneOnNormalLayer(search: ZoneSearch, previous: DropZone | undefined): DropZone {
  const nearest = nearestNormal(search, previous);
  if (nearest === undefined) {
    return { kind: 'empty' };
  }
  const { target, box } = nearest;
  const isOnHeader = isOnHeaderOf(box, target, search.pointer);
  const isInside = contains(box, search.pointer.x, search.pointer.y);
  if (search.layer !== 'normal') {
    return isOnHeader && isInside
      ? { kind: 'merge', cardId: target.id, isOnHeader }
      : { kind: 'empty' };
  }
  const seam = seamAt(nearest, search, previousOn(target.id, previous));
  if (seam !== undefined) {
    return { kind: 'insert', cardId: target.id, side: seam, isOnHeader };
  }
  return isInside ? { kind: 'merge', cardId: target.id, isOnHeader } : { kind: 'empty' };
}

/**
 * 指针落在哪个区（需求 0013、0014）：出了画布区是画布外；先看上层的固定卡、悬浮卡，在框里就整张合并；
 * 在已经让出来的空位里就还是那个插入；再看普通卡：靠近哪张卡就看指针在它哪道缝上（插入）还是在卡里面（合并）；
 * 离所有卡都远是空白。
 *
 * @param previous 上一次算出的区：做迟滞；拖起来第一次算时不给
 */
export function dropZoneAt(search: ZoneSearch, previous?: DropZone): DropZone {
  const { x, y } = search.pointer;
  const area = { left: 0, top: 0, ...search.areaSize };
  if (!contains(area, x, y)) {
    return { kind: 'outside' };
  }
  return zoneOnUpperLayer(search) ?? heldZone(search) ?? zoneOnNormalLayer(search, previous);
}

/** 一道缝在框上的位置：竖缝是框的左边或右边，横缝是上边或下边（像素，跟框同一套坐标）。 */
export function seamLineOf(
  box: PixelBox,
  side: InsertSide,
): {
  readonly x: number;
  readonly y: number;
  readonly length: number;
  readonly isVertical: boolean;
} {
  const isVertical = side === 'left' || side === 'right';
  if (isVertical) {
    return {
      x: side === 'left' ? box.left : box.left + box.width,
      y: box.top + box.height / HALF,
      length: box.height,
      isVertical,
    };
  }
  return {
    x: box.left + box.width / HALF,
    y: side === 'top' ? box.top : box.top + box.height,
    length: box.width,
    isVertical,
  };
}

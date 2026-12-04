import type { CardId } from '@openatelier/sdk';
import type { GridRect } from '../layout/grid.ts';
import type { CardStatus } from './canvas-state.ts';

// 拖整张卡、拖页签时，指针落在哪个区就做哪件事：缝带插进去、标题栏合并、卡身和画布外回原处、
// 空白处跟着卡落下。只认几何，单位是像素；界面把模型里的卡换算成像素框交给这里。

/** 像素框：左、上、宽、高。 */
interface PixelBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 一张能被指针碰到的卡：在它那一层里占的像素框，标题栏多高；占网格的卡带着网格位置。 */
export interface ZoneTarget {
  readonly id: CardId;
  readonly layer: CardStatus;
  /**
   * 普通卡按滚动画布算，固定卡、悬浮卡按画布区算。占网格的卡给整格的框（含四周半个缝），
   * 两张挨着的卡的框正好接上，指针落在缝里也算碰到了卡。
   */
  readonly box: PixelBox;
  /** 从框的上边往下多高是标题栏。 */
  readonly headerHeight: number;
  /** 占网格的卡在它那一层里的位置：插到它前后时按它算列。 */
  readonly rect?: GridRect | undefined;
}

/** 指针落在的区。带着框的区换区时有迟滞。 */
export type DropZone =
  | { readonly kind: 'gap'; readonly col: number; readonly box: PixelBox }
  | { readonly kind: 'header'; readonly cardId: CardId; readonly box: PixelBox }
  | { readonly kind: 'body'; readonly box: PixelBox }
  | { readonly kind: 'empty' }
  | { readonly kind: 'outside' };

/** {@link dropZoneAt} 的输入。 */
export interface ZoneSearch {
  /** 指针在画布区里的位置。 */
  readonly pointer: { readonly x: number; readonly y: number };
  readonly areaSize: { readonly width: number; readonly height: number };
  /** 滚动画布此刻滚了多少像素：普通卡的框要减掉它才是画布区里的位置。 */
  readonly scrollLeft: number;
  /** 被拖的东西在哪一层。拖页签按普通层算：拖出来的新卡是普通卡。 */
  readonly layer: CardStatus;
  /** 拖起来那一刻的卡，不含被拖的那张：区不跟着挤占预览跑。 */
  readonly targets: readonly ZoneTarget[];
  /** 缝带从卡边上那条格线往卡里伸多宽。 */
  readonly bandWidth: number;
  /** 换区要越过交界多远。 */
  readonly hysteresis: number;
}

const HALF = 2;

/** 从下到上：上层盖住下层。 */
const LAYER_ORDER: readonly CardStatus[] = ['normal', 'pinned', 'floating'];

function contains(box: PixelBox, x: number, y: number): boolean {
  return x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height;
}

function inflated(box: PixelBox, margin: number): PixelBox {
  return {
    left: box.left - margin,
    top: box.top - margin,
    width: box.width + margin * HALF,
    height: box.height + margin * HALF,
  };
}

/** 框换到画布区里：普通卡跟着滚动，减掉滚动的距离。 */
function boxInArea(target: ZoneTarget, scrollLeft: number): PixelBox {
  if (target.layer !== 'normal') {
    return target.box;
  }
  return { ...target.box, left: target.box.left - scrollLeft };
}

/** 一张卡切成的几块：左右缝带（只有同层的卡有）、中间的标题栏和卡身。几块互不重叠，迟滞才不会把邻块吞掉。 */
interface TargetParts {
  readonly leftBand: PixelBox | undefined;
  readonly rightBand: PixelBox | undefined;
  readonly header: PixelBox;
  readonly body: PixelBox;
}

function partsOf(box: PixelBox, target: ZoneTarget, bandWidth: number): TargetParts {
  const band = Math.min(bandWidth, box.width / HALF);
  const middle = { ...box, left: box.left + band, width: box.width - band * HALF };
  const headerHeight = Math.min(target.headerHeight, box.height);
  return {
    leftBand: band > 0 ? { ...box, width: band } : undefined,
    rightBand: band > 0 ? { ...box, left: box.left + box.width - band, width: band } : undefined,
    header: { ...middle, height: headerHeight },
    body: { ...middle, top: box.top + headerHeight, height: box.height - headerHeight },
  };
}

/** 同层的卡左右两条缝带：插到它前面（占它的列）、插到它后面（紧贴它的右边）。 */
function gapZoneIn(
  parts: TargetParts,
  rect: GridRect,
  pointer: ZoneSearch['pointer'],
): DropZone | undefined {
  const { x, y } = pointer;
  if (parts.leftBand !== undefined && contains(parts.leftBand, x, y)) {
    return { kind: 'gap', col: rect.col, box: parts.leftBand };
  }
  if (parts.rightBand !== undefined && contains(parts.rightBand, x, y)) {
    return { kind: 'gap', col: rect.col + rect.w, box: parts.rightBand };
  }
  return undefined;
}

/** 指针碰到了一张卡：它对被拖的东西来说是哪个区。下层卡的卡身不挡，返回 `undefined` 接着往下找。 */
function zoneOnTarget(target: ZoneTarget, search: ZoneSearch): DropZone | undefined {
  const box = boxInArea(target, search.scrollLeft);
  const { x, y } = search.pointer;
  if (!contains(box, x, y)) {
    return undefined;
  }
  const layerGap = LAYER_ORDER.indexOf(target.layer) - LAYER_ORDER.indexOf(search.layer);
  const { rect } = target;
  const isSameGridLayer = layerGap === 0 && rect !== undefined;
  const parts = partsOf(box, target, isSameGridLayer ? search.bandWidth : 0);
  const gap = rect === undefined ? undefined : gapZoneIn(parts, rect, search.pointer);
  if (gap !== undefined) {
    return gap;
  }
  if (contains(parts.header, x, y)) {
    return { kind: 'header', cardId: target.id, box: parts.header };
  }
  const isBelowDragged = layerGap < 0;
  return isBelowDragged ? undefined : { kind: 'body', box: parts.body };
}

/** 上一次的区还算不算：指针还在它的框外扩迟滞距离以内就沿用，免得在交界上来回跳。 */
function isStillIn(previous: DropZone | undefined, search: ZoneSearch): boolean {
  if (previous === undefined || !('box' in previous)) {
    return false;
  }
  const { x, y } = search.pointer;
  return contains(inflated(previous.box, search.hysteresis), x, y);
}

/**
 * 指针落在哪个区。从上往下找指针碰到的卡：比被拖的东西更上层的卡挡住了下面，按标题栏或卡身算；
 * 同层的卡先看左右缝带，再看标题栏、卡身；更下层的卡只认标题栏。都没碰到就是空白。
 *
 * @param previous 上一次算出的区，用来做迟滞；拖起来第一次算时不给
 */
export function dropZoneAt(search: ZoneSearch, previous?: DropZone): DropZone {
  const { x, y } = search.pointer;
  const area = { left: 0, top: 0, ...search.areaSize };
  if (!contains(area, x, y)) {
    return { kind: 'outside' };
  }
  if (isStillIn(previous, search) && previous !== undefined) {
    return previous;
  }
  const fromTop = LAYER_ORDER.toReversed().flatMap((layer) =>
    search.targets.filter((target) => target.layer === layer),
  );
  for (const target of fromTop) {
    const zone = zoneOnTarget(target, search);
    if (zone !== undefined) {
      return zone;
    }
  }
  return { kind: 'empty' };
}

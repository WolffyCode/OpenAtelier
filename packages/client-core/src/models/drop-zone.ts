import type { CardId } from '@openatelier/sdk';
import type { InsertSide } from '../layout/row-insert.ts';
import type { CardStatus } from './canvas-state.ts';

// 拖整张卡、拖页签时，指针落在哪个区就做哪件事：合并、插进一排、落在空白处、回原处。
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

/** 指针是从目标卡的哪条边进来的。 */
type EntrySide = 'left' | 'right' | 'top' | 'bottom';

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
}

/**
 * 指针落在的区。落在卡上的区带着指针在不在那张卡的标题栏上：拖页签并进去时，在标题栏上就按页签中线插到那里；
 * 在自己的卡的标题栏上就是调顺序。
 */
export type DropZone =
  | {
      readonly kind: 'merge';
      readonly cardId: CardId;
      readonly entry: EntrySide;
      readonly isOnHeader: boolean;
    }
  | {
      readonly kind: 'insert';
      readonly cardId: CardId;
      readonly side: InsertSide;
      readonly entry: EntrySide;
      readonly isOnHeader: boolean;
    }
  | { readonly kind: 'empty' }
  | { readonly kind: 'outside' };

/** {@link dropZoneAt} 的输入。 */
export interface ZoneSearch {
  /** 指针在画布区里的位置。 */
  readonly pointer: Point;
  /** 上一次指针在哪：用来算是从卡的哪条边进来的。拖起来第一次算时不给。 */
  readonly from?: Point | undefined;
  readonly areaSize: { readonly width: number; readonly height: number };
  /** 滚动画布此刻滚了多少像素：普通卡的框要减掉它才是画布区里的位置。 */
  readonly scrollLeft: number;
  /** 被拖的东西在哪一层。拖页签按普通层算：拖出来的新卡是普通卡。 */
  readonly layer: CardStatus;
  /** 拖起来那一刻的卡，不含被拖的那张：区不跟着预览跑。同一层里排在后面的画在上面。 */
  readonly targets: readonly ZoneTarget[];
  /** 从左右进来时，合并区最宽多少像素：宽卡的合并区封顶。 */
  readonly mergeReach: number;
  /** 合并区和插入区的分界，要越过多远才换。 */
  readonly splitHysteresis: number;
  /** 进出一张卡的边，要越过多远才算。 */
  readonly edgeHysteresis: number;
}

const HALF = 2;
/** 从左右进来时，卡宽分成三份，靠近进来那边的两份是合并区。 */
const MERGE_PARTS = 2;
const ALL_PARTS = 3;

/** 从上到下：上层盖住下层。 */
const LAYERS_FROM_TOP: readonly CardStatus[] = ['floating', 'pinned', 'normal'];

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

/**
 * 指针是从框的哪条边进来的：按它进来之前在框外的哪一侧算。左右两侧优先——拖动时按住的是标题栏，
 * 指针贴着卡的上边走，按「离哪条边近」算会一律判成从上面进来，横着拖就永远走不到插入区。
 * 没有上一次的位置（拖起来第一帧就在卡上）时，按离哪条边近算。
 */
function entrySideOf(box: PixelBox, pointer: Point, from: Point | undefined): EntrySide {
  if (from !== undefined) {
    if (from.x < box.left) {
      return 'left';
    }
    if (from.x >= box.left + box.width) {
      return 'right';
    }
    if (from.y < box.top) {
      return 'top';
    }
    if (from.y >= box.top + box.height) {
      return 'bottom';
    }
  }
  const distances: readonly (readonly [EntrySide, number])[] = [
    ['left', pointer.x - box.left],
    ['right', box.left + box.width - pointer.x],
    ['top', pointer.y - box.top],
    ['bottom', box.top + box.height - pointer.y],
  ];
  const [nearest] = distances.toSorted((first, second) => first[1] - second[1]);
  return nearest?.[0] ?? 'left';
}

/** 落在某张卡上的区：合并或插入。 */
type CardZone = Extract<DropZone, { readonly cardId: CardId }>;

/** 同一张卡上一次的区：用来沿用进来的边、做迟滞。 */
function previousOn(cardId: CardId, previous: DropZone | undefined): CardZone | undefined {
  return previous !== undefined && 'cardId' in previous && previous.cardId === cardId
    ? previous
    : undefined;
}

// 上一次在合并区，分界往里挪，要多走一段才进插入区；上一次在插入区，分界往外挪
function boundaryShift(before: DropZone | undefined, hysteresis: number): number {
  if (before?.kind === 'merge') {
    return hysteresis;
  }
  return before?.kind === 'insert' ? -hysteresis : 0;
}

/**
 * 普通卡拖到普通卡上：从左右进来时，离进来那条边 2/3（最多 `mergeReach`）以内是合并区，再往里是插入区，
 * 插到远端那一边；从上下进来时整张都是合并区。
 */
function splitZone(
  target: { readonly merge: Extract<DropZone, { kind: 'merge' }>; readonly box: PixelBox },
  search: ZoneSearch,
  before: DropZone | undefined,
): DropZone {
  const { merge, box } = target;
  const { cardId, entry, isOnHeader } = merge;
  if (entry === 'top' || entry === 'bottom') {
    return merge;
  }
  const { x } = search.pointer;
  const depth = entry === 'right' ? box.left + box.width - x : x - box.left;
  const reach = Math.min((box.width * MERGE_PARTS) / ALL_PARTS, search.mergeReach);
  if (depth < reach + boundaryShift(before, search.splitHysteresis)) {
    return merge;
  }
  return {
    kind: 'insert',
    cardId,
    side: entry === 'right' ? 'before' : 'after',
    entry,
    isOnHeader,
  };
}

/**
 * 指针碰到了一张卡：它对被拖的东西来说是哪个区。固定卡、悬浮卡整张都是合并区；
 * 普通卡对普通卡（和页签）分合并区和插入区；拖固定卡、悬浮卡时下层的普通卡只认标题栏，
 * 卡身返回 `undefined`，当空白。指针刚碰到时按离哪条边最近定进来的方向，之后一直沿用，出了框外扩的迟滞距离才算离开。
 */
function zoneOnTarget(
  target: ZoneTarget,
  search: ZoneSearch,
  previous: DropZone | undefined,
): DropZone | undefined {
  const box = boxInArea(target, search.scrollLeft);
  const { x, y } = search.pointer;
  const before = previousOn(target.id, previous);
  const reachBox = before === undefined ? box : inflated(box, search.edgeHysteresis);
  if (!contains(reachBox, x, y)) {
    return undefined;
  }
  const entry = before?.entry ?? entrySideOf(box, search.pointer, search.from);
  const header = { ...reachBox, height: box.top + target.headerHeight - reachBox.top };
  const isOnHeader = contains(header, x, y);
  const merge = { kind: 'merge', cardId: target.id, entry, isOnHeader } as const;
  if (target.layer !== 'normal') {
    return merge;
  }
  if (search.layer === 'normal') {
    return splitZone({ merge, box }, search, before);
  }
  return isOnHeader ? merge : undefined;
}

/** 按从上到下的次序排好要找的卡：同一层后画的在上面；上一次碰到的那张在它那一层里排最前，迟滞才压得住隔壁。 */
function targetsFromTop(search: ZoneSearch, previous: DropZone | undefined): ZoneTarget[] {
  const previousId = previous !== undefined && 'cardId' in previous ? previous.cardId : undefined;
  return LAYERS_FROM_TOP.flatMap((layer) => {
    const inLayer = search.targets.filter((target) => target.layer === layer).toReversed();
    const sticky = inLayer.filter((target) => target.id === previousId);
    return [...sticky, ...inLayer.filter((target) => target.id !== previousId)];
  });
}

/**
 * 指针落在哪个区：从上往下找指针下面的卡（悬浮、固定、普通），交给 {@link zoneOnTarget}；
 * 都没碰到就是空白，出了画布区就是画布外。
 *
 * @param previous 上一次算出的区：同一张卡上沿用进来的边、做迟滞；拖起来第一次算时不给
 */
export function dropZoneAt(search: ZoneSearch, previous?: DropZone): DropZone {
  const { x, y } = search.pointer;
  const area = { left: 0, top: 0, ...search.areaSize };
  if (!contains(area, x, y)) {
    return { kind: 'outside' };
  }
  for (const target of targetsFromTop(search, previous)) {
    const zone = zoneOnTarget(target, search, previous);
    if (zone !== undefined) {
      return zone;
    }
  }
  return { kind: 'empty' };
}

import type { CardId } from '@openatelier/sdk';
import type { CardState } from '../models/canvas-state.ts';
import { rectsOverlap, type WorldRect } from './world.ts';

// 只画眼前的卡（需求 0023 的二维版；0186 先做了最简单的一版，0193 做完整）。几个数照 Cate
// （`cate@ad76a2a0:src/shells/desktop/ui/client/layout/canvas/visibleNodes.ts`：外扩 `:70`、停 120 毫秒 `:118`、每帧一张 `:156`）：
// - 视口四周各外扩 1/4 屏：快平移进来的卡框和内容已经挂好，不会一露头才开始画；
// - 缩放过程中不改挂哪些卡，停下 120 毫秒再结算（外壳管计时，见 SETTLE_AFTER_ZOOM_MS）；
// - 镜头带进来的卡每帧最多新挂一张，免得一帧里挂十几张卡掉帧；
// - 离开的卡先藏起来（不画，实例和状态都在），30 秒后才卸掉，来回平移不用重挂。
const MARGIN_RATIO = 0.25;
const BOTH_SIDES = 2;
/** 缩放停下多久再结算挂哪些卡（毫秒）。 */
export const SETTLE_AFTER_ZOOM_MS = 120;
/** 离开的卡藏多久才卸掉（毫秒）。 */
export const PARK_MS = 30_000;

function grown(viewport: WorldRect, ratio: number): WorldRect {
  const marginX = viewport.w * ratio;
  const marginY = viewport.h * ratio;
  return {
    x: viewport.x - marginX,
    y: viewport.y - marginY,
    w: viewport.w + marginX * BOTH_SIDES,
    h: viewport.h + marginY * BOTH_SIDES,
  };
}

/** 露在视口里的卡：页签的模型按它暂停、恢复。 */
export function cardIdsInView(cards: readonly CardState[], viewport: WorldRect): CardId[] {
  return cards.flatMap((card) => (rectsOverlap(card.rect, viewport) ? [card.id] : []));
}

/**
 * 该画的卡：`kept` 里一直画的（放大的、拖着的、选中的）、露在视口里的、在外扩 1/4 屏里的，按这个先后排
 * （每帧只挂一张时先挂眼前的）。
 */
export function cardIdsWanted(
  cards: readonly CardState[],
  viewport: WorldRect,
  kept: ReadonlySet<CardId>,
): CardId[] {
  const reach = grown(viewport, MARGIN_RATIO);
  const always = cards.filter((card) => kept.has(card.id));
  const rest = cards.filter((card) => !kept.has(card.id) && rectsOverlap(card.rect, reach));
  const inView = rest.filter((card) => rectsOverlap(card.rect, viewport));
  const nearby = rest.filter((card) => !rectsOverlap(card.rect, viewport));
  return [...always, ...inView, ...nearby].map((card) => card.id);
}

/** 两组 id 是不是一模一样（顺序也一样）。 */
export function isSameIds(first: readonly CardId[], second: readonly CardId[]): boolean {
  return first.length === second.length && first.every((id, index) => second[index] === id);
}

/** 挂着哪些卡。没变的时候各个函数原样返回同一个对象，外壳按对象是不是同一个决定要不要重画。 */
export interface DrawnCards {
  /** 挂着、在画的。 */
  readonly shown: ReadonlySet<CardId>;
  /** 挂着但藏起来的（离开了够得着的那一块）：id → 从什么时候开始藏（毫秒）。 */
  readonly parked: ReadonlyMap<CardId, number>;
  /** 该挂、还没挂的，按先后排：每帧挂一张。 */
  readonly waiting: readonly CardId[];
}

/** 一张卡都没挂：第一次结算之前。 */
export const NO_DRAWN_CARDS: DrawnCards = { shown: new Set(), parked: new Map(), waiting: [] };

/**
 * 按该画的卡重新结算（需求 0193）：已经挂着的（在画的、藏着的）马上画，不花挂载的工夫；`mountNow` 里的（第一次画时是全部，
 * 卡片本身变了时是新来的卡和一直要画的卡）也马上挂，用户刚开的卡不用等；别的排队，每帧挂一张。不该画的藏起来，
 * 藏着的照旧记着开始藏的时刻；`onCanvas` 是画布上此刻有的卡，已经关掉的不藏、直接丢掉，不白占 30 秒。
 */
export function settleDrawnCards(
  previous: DrawnCards,
  wanted: readonly CardId[],
  options: {
    readonly now: number;
    readonly mountNow: ReadonlySet<CardId>;
    readonly onCanvas: ReadonlySet<CardId>;
  },
): DrawnCards {
  const wantedIds = new Set(wanted);
  const shown = new Set<CardId>();
  const waiting: CardId[] = [];
  for (const id of wanted) {
    const isMounted = previous.shown.has(id) || previous.parked.has(id);
    if (isMounted || options.mountNow.has(id)) {
      shown.add(id);
    } else {
      waiting.push(id);
    }
  }
  const parked = new Map<CardId, number>();
  const isLeaving = (id: CardId): boolean => !wantedIds.has(id) && options.onCanvas.has(id);
  for (const [id, since] of previous.parked) {
    if (isLeaving(id)) {
      parked.set(id, since);
    }
  }
  for (const id of previous.shown) {
    if (isLeaving(id)) {
      parked.set(id, options.now);
    }
  }
  const next = { shown, parked, waiting };
  return isSameDrawn(previous, next) ? previous : next;
}

/** 挂下一张排队的（每帧调一次）；没有排队的就原样返回。 */
export function mountNextWaiting(previous: DrawnCards): DrawnCards {
  const [next, ...rest] = previous.waiting;
  if (next === undefined) {
    return previous;
  }
  return { ...previous, shown: new Set([...previous.shown, next]), waiting: rest };
}

/** 卸掉藏够 {@link PARK_MS} 的；没有就原样返回。 */
export function unmountLongParked(previous: DrawnCards, now: number): DrawnCards {
  const parked = new Map([...previous.parked].filter(([, since]) => now - since < PARK_MS));
  return parked.size === previous.parked.size ? previous : { ...previous, parked };
}

/** 藏着的卡里最早什么时候该卸（毫秒）；没有藏着的就是 `undefined`。外壳按它定下一次卸的时刻。 */
export function nextUnmountAt(drawn: DrawnCards): number | undefined {
  const starts = [...drawn.parked.values()];
  return starts.length === 0 ? undefined : Math.min(...starts) + PARK_MS;
}

function isSameDrawn(first: DrawnCards, second: DrawnCards): boolean {
  const isSameShown =
    first.shown.size === second.shown.size && [...first.shown].every((id) => second.shown.has(id));
  const isSameParked =
    first.parked.size === second.parked.size &&
    [...first.parked].every(([id, since]) => second.parked.get(id) === since);
  return isSameShown && isSameParked && isSameIds(first.waiting, second.waiting);
}

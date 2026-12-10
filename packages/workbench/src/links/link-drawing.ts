import type { CanvasState, CardState } from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { linkShape, type AreaBox, type AreaPoint, type LinkShape } from './link-geometry.ts';
import type { LinkView } from './link-views.ts';

/** 画出来的一条线。 */
interface DrawnLine {
  readonly key: string;
  readonly view: LinkView;
  readonly shape: LinkShape;
}

/** 这一帧要画的全部东西，坐标都是画布区里的像素。 */
export interface Drawing {
  readonly lines: readonly DrawnLine[];
  /** 线指着的卡：描一圈同色的边。 */
  readonly targets: readonly {
    readonly cardId: CardId;
    readonly box: AreaBox;
    readonly colorSlot: number;
  }[];
  /** 发起的页签上的小点。 */
  readonly sources: readonly {
    readonly tabId: TabId;
    readonly at: AreaPoint;
    readonly colorSlot: number;
  }[];
  /** 每张卡的位置：「选择已有」点选时在上面盖按钮，到达提示、找卡时闪一下。 */
  readonly cards: ReadonlyMap<CardId, AreaBox>;
  /** 每个页签的位置：到达提示亮一下。 */
  readonly tabs: ReadonlyMap<TabId, AreaBox>;
}

/** 什么都不画。 */
export const NOTHING: Drawing = {
  lines: [],
  targets: [],
  sources: [],
  cards: new Map(),
  tabs: new Map(),
};

const SOURCE_DOT_INSET = 3;

function boxIn(element: Element, area: DOMRect): AreaBox {
  const rect = element.getBoundingClientRect();
  return {
    left: rect.left - area.left,
    top: rect.top - area.top,
    right: rect.right - area.left,
    bottom: rect.bottom - area.top,
  };
}

/** 没画出来的卡（滚出视口的普通卡，需求 0023）按模型里的位置算的框；算不了时是 `undefined`。 */
export type UndrawnCardBox = (card: CardState) => AreaBox | undefined;

const PARKED_CARD = '[data-parked="true"]';

// 放大时被挡住的卡不画：线连到看不见的卡上没有意义；滚出去没画的卡按模型里的位置算，线照样连过去
function measureCards(
  root: HTMLElement,
  state: CanvasState,
  measure: { readonly area: DOMRect; readonly undrawnBox: UndrawnCardBox },
): Map<CardId, AreaBox> {
  const boxes = new Map<CardId, AreaBox>();
  const isSomethingMaximized = state.maximizedCardId !== null;
  for (const card of state.cards) {
    const element = root.querySelector(`[data-card-id="${card.id}"]`);
    if (element instanceof HTMLElement) {
      if (element.dataset.hidden !== 'true') {
        boxes.set(card.id, boxIn(element, measure.area));
      }
      continue;
    }
    const box = isSomethingMaximized ? undefined : measure.undrawnBox(card);
    if (box !== undefined) {
      boxes.set(card.id, box);
    }
  }
  return boxes;
}

// 卡里只有一个页签时没有页签条，标题那一块就是它。藏着的卡（需求 0193）里的页签不量：它是 content-visibility: hidden，
// 量里面的东西会逼浏览器给跳过的内容排一次版，每帧一次；线照样连到卡框，起点的小点本来也看不见
function measureTabs(
  root: HTMLElement,
  tabIds: Iterable<TabId>,
  area: DOMRect,
): Map<TabId, AreaBox> {
  const boxes = new Map<TabId, AreaBox>();
  for (const tabId of tabIds) {
    const element = root.querySelector(`[data-tab-id="${tabId}"], [data-sole-tab-id="${tabId}"]`);
    const isInParkedCard = element?.closest(PARKED_CARD) !== null;
    if (element !== null && !isInParkedCard) {
      boxes.set(tabId, boxIn(element, area));
    }
  }
  return boxes;
}

function countUp(counts: Map<CardId, number>, cardId: CardId): number {
  const index = counts.get(cardId) ?? 0;
  counts.set(cardId, index + 1);
  return index;
}

/**
 * 量一遍页面上卡片和页签的位置，算出这一帧要画的线、描边、小点。`root` 是画布区，
 * `tabIds` 是除了线的起点以外还要量的页签（到达提示），`undrawnBox` 给没画出来的卡算框。
 */
export function drawingOf(
  root: HTMLElement,
  state: CanvasState,
  wanted: {
    readonly views: readonly LinkView[];
    readonly tabIds: readonly TabId[];
    readonly undrawnBox: UndrawnCardBox;
  },
): Drawing {
  const area = root.getBoundingClientRect();
  const cards = measureCards(root, state, { area, undrawnBox: wanted.undrawnBox });
  const tabs = measureTabs(
    root,
    [...wanted.views.map((view) => view.fromTabId), ...wanted.tabIds],
    area,
  );
  const departures = new Map<CardId, number>();
  const arrivals = new Map<CardId, number>();
  const lines: DrawnLine[] = [];
  for (const view of wanted.views) {
    const from = cards.get(view.fromCardId);
    const to = cards.get(view.toCardId);
    if (from === undefined || to === undefined) {
      continue;
    }
    const stagger = {
      outIndex: countUp(departures, view.fromCardId),
      inIndex: countUp(arrivals, view.toCardId),
    };
    lines.push({
      key: `${view.fromTabId}>${view.toCardId}`,
      view,
      shape: linkShape(from, to, stagger),
    });
  }
  const targets = lines.flatMap(({ view }) => {
    const box = cards.get(view.toCardId);
    return view.isDim || box === undefined
      ? []
      : [{ cardId: view.toCardId, box, colorSlot: view.colorSlot }];
  });
  const sources = lines.flatMap(({ view }) => {
    const box = tabs.get(view.fromTabId);
    const at =
      box === undefined
        ? undefined
        : { x: box.right - SOURCE_DOT_INSET, y: box.top + SOURCE_DOT_INSET };
    return at === undefined ? [] : [{ tabId: view.fromTabId, at, colorSlot: view.colorSlot }];
  });
  return { lines, targets, sources, cards, tabs };
}

/** 一帧画的东西的指纹：跟上一帧一样就不用重画。 */
export function signatureOf(drawing: Drawing): string {
  return JSON.stringify([
    drawing.lines.map(({ key, view, shape }) => [
      key,
      view.isDim,
      view.isFlash,
      view.colorSlot,
      shape.curve,
    ]),
    drawing.targets,
    drawing.sources,
    [...drawing.cards],
    [...drawing.tabs],
  ]);
}

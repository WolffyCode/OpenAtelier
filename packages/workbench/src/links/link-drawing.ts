import type { CanvasState } from '@openatelier/client-core';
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

// 放大时被挡住的卡不画：线连到看不见的卡上没有意义
function measureCards(root: HTMLElement, state: CanvasState, area: DOMRect): Map<CardId, AreaBox> {
  const boxes = new Map<CardId, AreaBox>();
  for (const card of state.cards) {
    const element = root.querySelector(`[data-card-id="${card.id}"]`);
    if (element instanceof HTMLElement && element.dataset.hidden !== 'true') {
      boxes.set(card.id, boxIn(element, area));
    }
  }
  return boxes;
}

// 卡里只有一个页签时没有页签条，标题那一块就是它
function measureTabs(
  root: HTMLElement,
  tabIds: Iterable<TabId>,
  area: DOMRect,
): Map<TabId, AreaBox> {
  const boxes = new Map<TabId, AreaBox>();
  for (const tabId of tabIds) {
    const element = root.querySelector(`[data-tab-id="${tabId}"], [data-sole-tab-id="${tabId}"]`);
    if (element !== null) {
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
 * `tabIds` 是除了线的起点以外还要量的页签（到达提示）。
 */
export function drawingOf(
  root: HTMLElement,
  state: CanvasState,
  wanted: { readonly views: readonly LinkView[]; readonly tabIds: readonly TabId[] },
): Drawing {
  const area = root.getBoundingClientRect();
  const cards = measureCards(root, state, area);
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

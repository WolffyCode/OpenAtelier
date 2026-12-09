import {
  BLANK_CARD_SIZE,
  cardPixelSize,
  type CardState,
  type TabDestination,
  type TabState,
  type WorldPoint,
  type WorldRect,
} from '@openatelier/client-core';
import type { CardId, GridSize } from '@openatelier/sdk';
import { useDisplayText } from '@openatelier/ui';
import { useCallback, type PointerEvent } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { CardActions } from '../card/card-actions.ts';
import { currentTabState, readTabDisplay } from '../card/tab-display.ts';
import {
  areaOriginOf,
  isInArea,
  useCanvasEnvironment,
  worldAtClient,
  type CanvasEnvironment,
} from '../canvas/canvas-environment.ts';
import { useDragStore, type DragState } from '../canvas/drag-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import {
  headerOf,
  insertIndexAt,
  measureHeaderTargets,
  topCardAt,
  type HeaderTarget,
} from './header-targets.ts';
import { beginPointerDrag } from './pointer-drag.ts';

// 页签拖出来变成的新卡，指针落在它标题栏左边一点（设计第 3.2 节）
const GRAB_OFFSET = { x: 24, y: 16 } as const;

/** 松手时页签去哪：自己的卡里调顺序；插进别的卡的页签条；变成一张新卡放在 `rect`。 */
type TabTarget =
  | { readonly kind: 'reorder'; readonly insertIndex: number }
  | { readonly kind: 'join'; readonly cardId: CardId; readonly insertIndex: number }
  | { readonly kind: 'detach'; readonly rect: WorldRect };

interface TabDragContext {
  readonly card: CardState;
  readonly tab: TabState;
  readonly environment: CanvasEnvironment;
  /** 拖出来的新卡多大（世界像素）。 */
  readonly newCardSize: { readonly w: number; readonly h: number };
  /** 开拖时量好的标题栏和页签：拖动中不读布局。 */
  readonly headers: readonly HeaderTarget[];
  readonly areaOrigin: WorldPoint;
}

/** 指针在哪、要去哪：标题栏上是调顺序或插进去，别处（空白处、别的卡的卡身）是变成新卡。 */
function targetAt(context: TabDragContext, pointer: WorldPoint): TabTarget {
  const cards = context.environment.canvas.getState().cards;
  const header = headerOf(context.headers, topCardAt(cards, pointer), pointer);
  if (header === undefined) {
    const rect = {
      x: pointer.x - GRAB_OFFSET.x,
      y: pointer.y - GRAB_OFFSET.y,
      ...context.newCardSize,
    };
    return { kind: 'detach', rect };
  }
  const insertIndex = insertIndexAt(header, pointer.x);
  if (header.cardId === context.card.id) {
    return { kind: 'reorder', insertIndex };
  }
  return { kind: 'join', cardId: header.cardId, insertIndex };
}

/** 松手的地方对应哪条 moveTab 的去向。 */
function destinationOf(context: TabDragContext, target: TabTarget): TabDestination {
  if (target.kind === 'detach') {
    return { kind: 'new-card', rect: target.rect };
  }
  if (target.kind === 'join') {
    return { kind: 'card', cardId: target.cardId, index: target.insertIndex };
  }
  const { card, tab } = context;
  const currentIndex = card.tabs.findIndex((each) => each.id === tab.id);
  // 插入位置按挪走之前的顺序算，moveTab 要的是挪走之后的位置
  const index = target.insertIndex > currentIndex ? target.insertIndex - 1 : target.insertIndex;
  return { kind: 'card', cardId: card.id, index };
}

/** 把页签要去的地方画出来：标题栏里的插入线，或者新卡的虚线框。 */
function showTarget(store: DragState, context: TabDragContext, target: TabTarget): void {
  if (target.kind === 'detach') {
    store.update({ tabInsertion: null, newCardPreview: target.rect });
    return;
  }
  const cardId = target.kind === 'join' ? target.cardId : context.card.id;
  store.update({ tabInsertion: { cardId, index: target.insertIndex }, newCardPreview: null });
}

/**
 * 一次拖页签（需求 0186）：指针每动一下算出页签去哪，把插入线、新卡的虚线框、跟着指针的小标签写进拖动状态；
 * 松手时给出 moveTab 的去向。
 */
class TabDragSession {
  private target: TabTarget | undefined;
  private client: WorldPoint = { x: 0, y: 0 };
  private readonly context: TabDragContext;
  private readonly label: string;
  private readonly dragStore: StoreApi<DragState>;
  private stopFollowingCamera = (): void => undefined;

  constructor(
    context: TabDragContext,
    view: { readonly label: string; readonly dragStore: StoreApi<DragState> },
  ) {
    this.context = context;
    this.label = view.label;
    this.dragStore = view.dragStore;
  }

  begin(client: WorldPoint): void {
    this.dragStore.getState().update({
      liftedTabId: this.context.tab.id,
      isGridVisible: true,
      ghost: { ...client, label: this.label },
    });
    // 拖动中滚轮平移了画布，指针下的世界坐标变了，去处跟着重算
    this.stopFollowingCamera = this.context.environment.camera.subscribe(() =>
      this.follow(this.client),
    );
  }

  follow(client: WorldPoint): void {
    this.client = client;
    const { environment, areaOrigin } = this.context;
    const store = this.dragStore.getState();
    store.update({ ghost: { ...client, label: this.label } });
    // 拖到画布区外面（图标栏、顶栏、状态栏）没有去处，松手页签留在原处
    if (!isInArea(environment, areaOrigin, client)) {
      this.target = undefined;
      store.update({ tabInsertion: null, newCardPreview: null });
      return;
    }
    const target = targetAt(this.context, worldAtClient(environment, areaOrigin, client));
    this.target = target;
    showTarget(store, this.context, target);
  }

  /** 松手：不再跟着镜头，返回 moveTab 的去向；还没动过就是 `undefined`。 */
  finish(): TabDestination | undefined {
    this.stopFollowingCamera();
    return this.target === undefined ? undefined : destinationOf(this.context, this.target);
  }

  stop(): void {
    this.stopFollowingCamera();
  }
}

/**
 * 拖页签（需求 0186）：在自己标题栏里调顺序；拖到别的卡的标题栏插进它的页签条；拖到别处变成一张新卡，
 * 大小照这种卡片类型想要的大小，指针落在新卡标题栏左边一点。
 */
export function useTabDrag(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>, tab: TabState) => void {
  const environment = useCanvasEnvironment();
  const { runtime } = useWorkbench();
  const dragStore = useDragStore();
  const display = useDisplayText();
  return useCallback(
    (event: PointerEvent<HTMLElement>, tab: TabState) => {
      const gridSize: GridSize =
        tab.kind === 'blank'
          ? BLANK_CARD_SIZE
          : (runtime.cardTypes.findByComponent(tab.component)?.defaultSize ?? BLANK_CARD_SIZE);
      const cards = environment.canvas.getState().cards;
      const context: TabDragContext = {
        card,
        tab,
        environment,
        newCardSize: cardPixelSize(gridSize, environment.cell),
        headers: measureHeaderTargets(environment, cards),
        areaOrigin: areaOriginOf(environment),
      };
      const label = display(readTabDisplay(runtime, tab, currentTabState(runtime, tab)).title);
      const session = new TabDragSession(context, { label, dragStore });
      const settle = (): void => {
        session.stop();
        dragStore.getState().reset();
      };
      beginPointerDrag(event, {
        start: (startEvent) => session.begin({ x: startEvent.clientX, y: startEvent.clientY }),
        move: (moveEvent) => session.follow({ x: moveEvent.clientX, y: moveEvent.clientY }),
        drop: () => {
          const to = session.finish();
          if (to === undefined) {
            settle();
            return;
          }
          actions.run(
            environment.canvas.dispatch('moveTab', { tabId: tab.id, to }).finally(settle),
          );
        },
        cancel: settle,
      });
    },
    [card, actions, environment, runtime, dragStore, display],
  );
}

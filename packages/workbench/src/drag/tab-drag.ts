import {
  BLANK_CARD_SIZE,
  cardPixelSize,
  topCardAt,
  type CardState,
  type TabDestination,
  type TabState,
  type WorldPoint,
  type WorldRect,
} from '@openatelier/client-core';
import type { CardId, GridSize } from '@openatelier/sdk';
import { useCallback, type PointerEvent } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { beginPointerDrag } from '@openatelier/ui';
import type { CardActions } from '../card/card-actions.ts';
import { useTabTitleText } from '../component-host/tab-display.ts';
import {
  areaOriginOf,
  isInArea,
  useCanvasEnvironment,
  worldAtClient,
  type CanvasEnvironment,
} from '../canvas/canvas-environment.ts';
import {
  moveGhost,
  moveNewCardPreview,
  useDragStore,
  type DragState,
} from '../canvas/drag-store.ts';
import {
  headerOf,
  insertIndexAt,
  measureHeaderTargets,
  type HeaderTarget,
} from './header-targets.ts';
import { EdgePan } from './edge-pan.ts';
import { HeaderDwell } from './header-dwell.ts';
import { useCanvasRuntime } from '../canvas/canvas-runtime.ts';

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
  /** 拖出来的新卡多大（世界像素），开拖时定一次。 */
  readonly newCardSize: { readonly w: number; readonly h: number };
  readonly areaOrigin: WorldPoint;
}

/**
 * 指针在哪、要去哪：自己的标题栏上是调顺序；别的卡的标题栏上停够 0.12 秒是插进去（需求 0188），没停够、
 * 或者在别处（空白处、别的卡的卡身）是变成新卡。
 */
function targetAt(
  context: TabDragContext,
  where: { readonly headers: readonly HeaderTarget[]; readonly pointer: WorldPoint },
  dwell: HeaderDwell,
): TabTarget {
  const { headers, pointer } = where;
  const cards = context.environment.canvas.getState().cards;
  const header = headerOf(headers, topCardAt(cards, pointer), pointer);
  const isOwnHeader = header?.cardId === context.card.id;
  const armedId = dwell.track(header === undefined || isOwnHeader ? null : header.cardId);
  if (header !== undefined && isOwnHeader) {
    return { kind: 'reorder', insertIndex: insertIndexAt(header, pointer.x) };
  }
  if (header !== undefined && armedId === header.cardId) {
    return { kind: 'join', cardId: header.cardId, insertIndex: insertIndexAt(header, pointer.x) };
  }
  const rect = {
    x: pointer.x - GRAB_OFFSET.x,
    y: pointer.y - GRAB_OFFSET.y,
    ...context.newCardSize,
  };
  return { kind: 'detach', rect };
}

/**
 * 去处变了没有：变成新卡时只看类型（虚线框跟着指针挪由 DOM 直接改），插进去、调顺序时还要看插到哪。
 */
function isSameTarget(first: TabTarget | undefined, second: TabTarget | undefined): boolean {
  if (first === undefined || second === undefined) {
    return first === second;
  }
  if (first.kind === 'detach' || second.kind === 'detach') {
    return first.kind === second.kind;
  }
  if (first.insertIndex !== second.insertIndex) {
    return false;
  }
  if (first.kind === 'reorder' || second.kind === 'reorder') {
    return first.kind === second.kind;
  }
  return first.cardId === second.cardId;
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

/** 把页签要去的地方画出来：标题栏里的插入线（插进别的卡时它的标题栏染绿），或者新卡的虚线框。 */
function showTarget(store: DragState, context: TabDragContext, target: TabTarget): void {
  if (target.kind === 'detach') {
    store.update({ tabInsertion: null, mergeTargetId: null, newCardPreview: target.rect });
    return;
  }
  const cardId = target.kind === 'join' ? target.cardId : context.card.id;
  store.update({
    tabInsertion: { cardId, index: target.insertIndex },
    mergeTargetId: target.kind === 'join' ? target.cardId : null,
    newCardPreview: null,
  });
}

/**
 * 一次拖页签（需求 0186、0188）：指针每动一下算出页签去哪；去处变了才把插入线、新卡的虚线框写进拖动状态，
 * 跟着指针的小标签直接改 DOM。拖到画布区边上停一会儿画布往那边走。松手时给出 moveTab 的去向。
 */
class TabDragSession {
  private target: TabTarget | undefined;
  private client: WorldPoint = { x: 0, y: 0 };
  private readonly context: TabDragContext;
  private readonly label: string;
  private readonly dragStore: StoreApi<DragState>;
  private readonly dwell: HeaderDwell;
  private readonly edgePan: EdgePan;
  private headers: readonly HeaderTarget[] = [];
  private stopFollowingCamera = (): void => undefined;

  constructor(
    context: TabDragContext,
    view: { readonly label: string; readonly dragStore: StoreApi<DragState> },
  ) {
    this.context = context;
    this.label = view.label;
    this.dragStore = view.dragStore;
    this.dwell = new HeaderDwell(() => this.follow(this.client));
    this.edgePan = new EdgePan(context.environment);
  }

  begin(client: WorldPoint): void {
    this.client = client;
    // 真拖起来才量标题栏和页签（只是点一下切页签不量）；拖动中不读布局
    const { environment } = this.context;
    this.headers = measureHeaderTargets(environment, environment.canvas.getState().cards);
    this.dragStore.getState().update({
      liftedTabId: this.context.tab.id,
      isGridVisible: true,
      ghost: { ...client, label: this.label },
    });
    // 拖动中镜头挪了（滚轮、边缘自动平移），指针下的世界坐标变了，去处跟着重算
    this.stopFollowingCamera = this.context.environment.camera.subscribe(() =>
      this.follow(this.client),
    );
  }

  moveTo(client: WorldPoint): void {
    this.edgePan.follow(client);
    this.follow(client);
  }

  /** 松手：不再跟着镜头，返回 moveTab 的去向；还没动过就是 `undefined`。 */
  finish(): TabDestination | undefined {
    this.stop();
    return this.target === undefined ? undefined : destinationOf(this.context, this.target);
  }

  stop(): void {
    this.stopFollowingCamera();
    this.dwell.stop();
    this.edgePan.stop();
  }

  private follow(client: WorldPoint): void {
    this.client = client;
    const { environment, areaOrigin } = this.context;
    moveGhost(this.dragStore, client.x, client.y);
    // 拖到画布区外面（窗口外面）没有去处，松手页签留在原处
    const pointer = worldAtClient(environment, areaOrigin, client);
    const target = isInArea(environment, areaOrigin, client)
      ? targetAt(this.context, { headers: this.headers, pointer }, this.dwell)
      : undefined;
    if (isSameTarget(target, this.target)) {
      // 去处没变：变成新卡的虚线框跟着指针挪，直接改 DOM，不写拖动状态
      this.target = target;
      if (target?.kind === 'detach') {
        moveNewCardPreview(this.dragStore, target.rect);
      }
      return;
    }
    this.target = target;
    const store = this.dragStore.getState();
    if (target === undefined) {
      store.update({ tabInsertion: null, mergeTargetId: null, newCardPreview: null });
      return;
    }
    showTarget(store, this.context, target);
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
  const runtime = useCanvasRuntime();
  const dragStore = useDragStore();
  const titleOf = useTabTitleText();
  return useCallback(
    (event: PointerEvent<HTMLElement>, tab: TabState) => {
      const gridSize: GridSize =
        tab.kind === 'blank'
          ? BLANK_CARD_SIZE
          : (runtime.cardTypes.findByComponent(tab.component)?.defaultSize ?? BLANK_CARD_SIZE);
      const context: TabDragContext = {
        card,
        tab,
        environment,
        newCardSize: cardPixelSize(gridSize, environment.cell),
        areaOrigin: areaOriginOf(environment),
      };
      const label = titleOf(tab);
      const session = new TabDragSession(context, { label, dragStore });
      const settle = (): void => {
        session.stop();
        dragStore.getState().reset();
      };
      beginPointerDrag(event, {
        start: (startEvent) => session.begin({ x: startEvent.clientX, y: startEvent.clientY }),
        move: (moveEvent) => session.moveTo({ x: moveEvent.clientX, y: moveEvent.clientY }),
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
    [card, actions, environment, runtime, dragStore, titleOf],
  );
}

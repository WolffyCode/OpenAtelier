import {
  MOVE_SNAP_EDGES,
  topCardAt,
  type CardState,
  type WorldPoint,
  type WorldRect,
} from '@openatelier/client-core';
import { formatMessage, type CardId, type KeyboardPlatform } from '@openatelier/sdk';
import { useKeyboardSettings, useText } from '@openatelier/ui';
import { useCallback, type PointerEvent } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { flyMergeStrip } from '../card/arrival-motion.ts';
import type { CardActions } from '../card/card-actions.ts';
import { useTabTitleText } from '../card/tab-display.ts';
import {
  areaOriginOf,
  isInArea,
  useCanvasEnvironment,
  worldAtClient,
  type CanvasEnvironment,
} from '../canvas/canvas-environment.ts';
import { moveGhost, useDragStore, type DragState } from '../canvas/drag-store.ts';
import { messages } from '../messages.ts';
import { prefersReducedMotion } from '../motion.ts';
import { cardElementIn, closestCardElement, placeCardElement } from './card-element.ts';
import { EdgePan } from './edge-pan.ts';
import { HeaderDwell } from './header-dwell.ts';
import {
  headerOf,
  insertIndexAt,
  measureHeaderTargets,
  type HeaderTarget,
} from './header-targets.ts';
import { beginPointerDrag, type DragHandlers } from './pointer-drag.ts';
import { SnapSession } from './snap-guides.ts';

// 目标卡页签条里标出插到哪的那根竖线（card/tab-strip.tsx）
const TAB_INSERTION = '[data-tab-insertion]';

/** 一次拖卡要用到的东西。 */
interface MoveContext {
  readonly card: CardState;
  readonly element: HTMLElement;
  readonly environment: CanvasEnvironment;
  readonly dragStore: StoreApi<DragState>;
  readonly platform: KeyboardPlatform;
  /** 要并进别的卡时缩成的小条上写什么。 */
  readonly strip: { readonly label: string; readonly hint: string };
}

/** 松手就并进去的那张卡，和插到它页签条的第几个。 */
interface MergeTarget {
  readonly cardId: CardId;
  readonly index: number;
}

function isSameTarget(first: MergeTarget | undefined, second: MergeTarget | undefined): boolean {
  return first?.cardId === second?.cardId && first?.index === second?.index;
}

/**
 * 拖整张卡（需求 0186、0188）：卡贴着指针走，按下时指针在卡上哪一点，拖着走它还在那一点。按下时把画布区的位置量好，
 * 开拖时量好别的卡的标题栏；拖动中每次只按指针和此刻的镜头算出卡在世界里的位置、直接改 DOM 的 transform，不读布局、
 * 不走 React；拖动中镜头挪了（滚轮、边缘自动平移），卡照样跟着指针。
 *
 * 合并只认标题栏：指针在别的卡的标题栏上停够 0.12 秒，这张卡淡出、缩成跟着指针的小条，目标的标题栏染绿、
 * 页签条里一根竖线标出插到第几个；落在卡身上就是叠放。松手才交给画布模型。
 */
class CardMoveSession {
  private readonly context: MoveContext;
  private readonly areaOrigin: WorldPoint;
  private readonly grabbed: WorldPoint;
  private readonly dwell: HeaderDwell;
  private readonly edgePan: EdgePan;
  private headers: readonly HeaderTarget[] = [];
  private client: WorldPoint;
  private rect: WorldRect;
  private mergeTarget: MergeTarget | undefined;
  private snapping: SnapSession | undefined;
  private stopFollowingCamera = (): void => undefined;

  constructor(context: MoveContext, down: { readonly clientX: number; readonly clientY: number }) {
    this.context = context;
    this.areaOrigin = areaOriginOf(context.environment);
    this.client = { x: down.clientX, y: down.clientY };
    this.grabbed = this.pointerInWorld();
    this.rect = context.card.rect;
    this.dwell = new HeaderDwell(() => this.follow());
    this.edgePan = new EdgePan(context.environment);
  }

  begin(): void {
    const { card, element, environment, dragStore, platform } = this.context;
    Reflect.deleteProperty(element.dataset, 'returning');
    const others = environment.canvas.getState().cards.filter((each) => each.id !== card.id);
    this.headers = measureHeaderTargets(environment, others);
    this.snapping = new SnapSession(environment, {
      except: card.id,
      platform,
      onToggle: () => this.follow(),
    });
    dragStore.getState().update({ liftedCardId: card.id, isGridVisible: true });
    this.stopFollowingCamera = environment.camera.subscribe(() => this.follow());
  }

  moveTo(event: MouseEvent): void {
    this.client = { x: event.clientX, y: event.clientY };
    this.snapping?.followModifiers(event);
    this.edgePan.follow(this.client);
    this.follow();
  }

  /** 松手或取消：不再跟着镜头、不再计时、不再自动平移，擦掉参考线。 */
  stop(): void {
    this.stopFollowingCamera();
    this.snapping?.stop();
    this.dwell.stop();
    this.edgePan.stop();
  }

  /** 松手的地方在不在画布区里：拖到外面（窗口外面）松手不算落下，卡滑回原处。 */
  isOverArea(): boolean {
    return isInArea(this.context.environment, this.areaOrigin, this.client);
  }

  /**
   * 要合并时松手的过渡（需求 0218）：跟着指针的小条飞进目标卡页签条里插进去的位置，并过去的页签挂上时淡入。
   * 竖线在拖动状态清掉之前量；模型照常在松手时改，这里只管看的。
   */
  playMergeMotion(): void {
    const { card, environment, dragStore } = this.context;
    const strip = dragStore.getState().ghostRef.current;
    if (this.mergeTarget === undefined || strip === null) {
      return;
    }
    const target = cardElementIn(environment.areaRef.current, this.mergeTarget.cardId);
    flyMergeStrip(strip, target?.querySelector(TAB_INSERTION) ?? null);
    environment.arrivals.mark(card.tabs.map((tab) => tab.id));
  }

  /** 把这次拖动写进模型：要合并就并进去，不然挪到松手的地方；没挪地方返回 `undefined`。 */
  commit(): Promise<unknown> | undefined {
    const { card, environment } = this.context;
    if (this.mergeTarget !== undefined) {
      return environment.canvas.dispatch('mergeCards', {
        sourceCardId: card.id,
        targetCardId: this.mergeTarget.cardId,
        index: this.mergeTarget.index,
      });
    }
    const isUnmoved = this.rect.x === card.rect.x && this.rect.y === card.rect.y;
    if (isUnmoved) {
      return undefined;
    }
    return environment.canvas.dispatch('moveCard', { cardId: card.id, rect: this.rect });
  }

  /**
   * 卡滑回拖之前的地方：只动 transform（动画只动 transform 和 opacity）。减少动态效果时直接放回去：主题把过渡时长定成 0，
   * 不会有 transitionend，标上「在滑回去」就撤不掉了。
   */
  restore(): void {
    const { element, card } = this.context;
    Reflect.deleteProperty(element.dataset, 'merging');
    if (prefersReducedMotion()) {
      placeCardElement(element, card.rect);
      return;
    }
    element.dataset.returning = 'true';
    placeCardElement(element, card.rect);
    element.addEventListener(
      'transitionend',
      () => Reflect.deleteProperty(element.dataset, 'returning'),
      { once: true },
    );
  }

  private pointerInWorld(): WorldPoint {
    return worldAtClient(this.context.environment, this.areaOrigin, this.client);
  }

  // pointermove 已经按帧对齐了（Chromium），这里直接写 transform，不再套一层 rAF 多等一帧
  private follow(): void {
    const pointer = this.pointerInWorld();
    const { card, element } = this.context;
    const following = {
      ...card.rect,
      x: card.rect.x + pointer.x - this.grabbed.x,
      y: card.rect.y + pointer.y - this.grabbed.y,
    };
    // 吸上对齐参考线（需求 0192）：卡离指针差几像素，松手按吸上的位置落
    const offset = this.snapping?.snap(following, MOVE_SNAP_EDGES) ?? { x: 0, y: 0 };
    this.rect = { ...following, x: following.x + offset.x, y: following.y + offset.y };
    element.style.transform = `translate(${String(this.rect.x)}px, ${String(this.rect.y)}px)`;
    this.followMergeTarget(pointer);
    // 要并进别的卡时卡已经缩成小条，参考线没有意义
    if (this.mergeTarget !== undefined) {
      this.snapping?.clear();
    }
  }

  /** 指针下最上面那张卡的标题栏上停够了就是要合并；只在目标变了时写拖动状态，平时只挪小条。 */
  private followMergeTarget(pointer: WorldPoint): void {
    const { card, environment, dragStore } = this.context;
    const cards = environment.canvas.getState().cards;
    const header = headerOf(this.headers, topCardAt(cards, pointer, card.id), pointer);
    const armedId = this.dwell.track(header?.cardId ?? null);
    const isArmed = header !== undefined && armedId === header.cardId;
    const target = isArmed
      ? { cardId: header.cardId, index: insertIndexAt(header, pointer.x) }
      : undefined;
    if (isSameTarget(target, this.mergeTarget)) {
      moveGhost(dragStore, this.client.x, this.client.y);
      return;
    }
    this.mergeTarget = target;
    this.showMergeTarget(target);
  }

  private showMergeTarget(target: MergeTarget | undefined): void {
    const { element, dragStore, strip } = this.context;
    const store = dragStore.getState();
    if (target === undefined) {
      Reflect.deleteProperty(element.dataset, 'merging');
      store.update({ mergeTargetId: null, tabInsertion: null, ghost: null });
      return;
    }
    element.dataset.merging = 'true';
    store.update({
      mergeTargetId: target.cardId,
      tabInsertion: { cardId: target.cardId, index: target.index },
      ghost: { x: this.client.x, y: this.client.y, ...strip },
    });
  }
}

/** 缩成小条时写什么：当前页签的标题；不止一个页签时写「等 N 个页签」。 */
function useStripOf(): (card: CardState) => { label: string; hint: string } {
  const titleOf = useTabTitleText();
  const text = useText(messages);
  return useCallback(
    (card: CardState) => {
      const tab = card.tabs.find((each) => each.id === card.activeTabId) ?? card.tabs[0];
      const title = tab === undefined ? '' : titleOf(tab);
      const label =
        card.tabs.length > 1
          ? formatMessage(text.mergeStrip, { title, n: card.tabs.length })
          : title;
      return { label, hint: text.mergeHint };
    },
    [titleOf, text],
  );
}

/**
 * 挪卡（需求 0186、0188、0217）：拖标题栏；缩略、摘要档拖卡上哪里都行。自由挪到哪都行，叠在别的卡上也行，只动自己这张；
 * 停在别的卡的标题栏上就并进去。
 */
export function useCardMove(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>) => void {
  const environment = useCanvasEnvironment();
  const dragStore = useDragStore();
  const stripOf = useStripOf();
  const { platform } = useKeyboardSettings();
  return useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const element = closestCardElement(event.currentTarget);
      if (element === null) {
        return;
      }
      const context = { card, element, environment, dragStore, platform, strip: stripOf(card) };
      const session = new CardMoveSession(context, event);
      const settle = (): void => dragStore.getState().reset();
      const handlers: DragHandlers = {
        start: () => session.begin(),
        move: (moveEvent) => session.moveTo(moveEvent),
        drop: () => {
          session.stop();
          if (!session.isOverArea()) {
            session.restore();
            settle();
            return;
          }
          session.playMergeMotion();
          const command = session.commit();
          if (command === undefined) {
            settle();
            return;
          }
          actions.run(
            command
              .catch((error: unknown) => {
                session.restore();
                throw error;
              })
              .finally(settle),
          );
        },
        cancel: () => {
          session.stop();
          session.restore();
          settle();
        },
      };
      beginPointerDrag(event, handlers);
    },
    [card, actions, environment, dragStore, stripOf, platform],
  );
}

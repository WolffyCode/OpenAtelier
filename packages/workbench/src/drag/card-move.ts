import type { CardState, WorldPoint, WorldRect } from '@openatelier/client-core';
import { useCallback, type PointerEvent } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { CardActions } from '../card/card-actions.ts';
import {
  areaOriginOf,
  isInArea,
  useCanvasEnvironment,
  worldAtClient,
  type CanvasEnvironment,
} from '../canvas/canvas-environment.ts';
import { useDragStore, type DragState } from '../canvas/drag-store.ts';
import { closestCardElement, placeCardElement } from './card-element.ts';
import { beginPointerDrag } from './pointer-drag.ts';

/** 一次拖卡要用到的东西。 */
interface MoveContext {
  readonly card: CardState;
  readonly element: HTMLElement;
  readonly environment: CanvasEnvironment;
  readonly dragStore: StoreApi<DragState>;
}

/**
 * 拖整张卡（需求 0186）：卡贴着指针走，按下时指针在卡上哪一点，拖着走它还在那一点。按下时把画布区的位置量好，
 * 拖动中每次只按指针和此刻的镜头算出卡在世界里的位置、直接改 DOM 的 transform，不读布局、不走 React；
 * 拖动中滚轮平移了画布，卡照样跟着指针。松手才交给画布模型。
 */
class CardMoveSession {
  private readonly context: MoveContext;
  private readonly areaOrigin: WorldPoint;
  private readonly grabbed: WorldPoint;
  private client: WorldPoint;
  private rect: WorldRect;
  private stopFollowingCamera = (): void => undefined;

  constructor(context: MoveContext, down: { readonly clientX: number; readonly clientY: number }) {
    this.context = context;
    this.areaOrigin = areaOriginOf(context.environment);
    this.client = { x: down.clientX, y: down.clientY };
    this.grabbed = this.pointerInWorld();
    this.rect = context.card.rect;
  }

  begin(): void {
    const { card, element, environment, dragStore } = this.context;
    Reflect.deleteProperty(element.dataset, 'returning');
    dragStore.getState().update({ liftedCardId: card.id, isGridVisible: true });
    this.stopFollowingCamera = environment.camera.subscribe(() => this.follow());
  }

  moveTo(clientX: number, clientY: number): void {
    this.client = { x: clientX, y: clientY };
    this.follow();
  }

  /** 松手或取消：不再跟着镜头。 */
  stop(): void {
    this.stopFollowingCamera();
  }

  /** 松手的地方在不在画布区里：拖到外面（图标栏、顶栏、状态栏）松手不算落下，卡滑回原处。 */
  isOverArea(): boolean {
    return isInArea(this.context.environment, this.areaOrigin, this.client);
  }

  /** 把这次拖动写进模型；没挪地方返回 `undefined`。 */
  commit(): Promise<unknown> | undefined {
    const { card, environment } = this.context;
    const isUnmoved = this.rect.x === card.rect.x && this.rect.y === card.rect.y;
    if (isUnmoved) {
      return undefined;
    }
    return environment.canvas.dispatch('moveCard', { cardId: card.id, rect: this.rect });
  }

  /** 卡滑回拖之前的地方：只动 transform（动画只动 transform 和 opacity）。 */
  restore(): void {
    const { element, card } = this.context;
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
    this.rect = {
      ...card.rect,
      x: card.rect.x + pointer.x - this.grabbed.x,
      y: card.rect.y + pointer.y - this.grabbed.y,
    };
    element.style.transform = `translate(${String(this.rect.x)}px, ${String(this.rect.y)}px)`;
  }
}

/** 拖标题栏挪卡（需求 0186）：自由挪到哪都行，叠在别的卡上也行，只动自己这张。 */
export function useCardMove(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>) => void {
  const environment = useCanvasEnvironment();
  const dragStore = useDragStore();
  return useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const element = closestCardElement(event.currentTarget);
      if (element === null) {
        return;
      }
      const session = new CardMoveSession({ card, element, environment, dragStore }, event);
      const settle = (): void => dragStore.getState().reset();
      beginPointerDrag(event, {
        start: () => session.begin(),
        move: (moveEvent) => session.moveTo(moveEvent.clientX, moveEvent.clientY),
        drop: () => {
          session.stop();
          if (!session.isOverArea()) {
            session.restore();
            settle();
            return;
          }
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
      });
    },
    [card, actions, environment, dragStore],
  );
}

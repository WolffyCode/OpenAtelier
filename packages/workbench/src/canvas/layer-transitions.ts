import type { CardStatus } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';

const NO_TRANSITION = 'none';

/** 一张卡换层前在屏幕上的框，以及它要换成什么状态。 */
interface RememberedMove {
  readonly box: DOMRect;
  readonly status: CardStatus;
}

/**
 * 换层的过渡：卡换状态时会挪到另一层的容器里，React 在那儿重新画一个元素，CSS 过渡起不了作用。
 * 换状态前记下卡在屏幕上的框；新元素挂上后先摆在旧框上、读一次布局，再放回自己的位置，
 * 已有的 `left`、`top`、`width`、`height` 过渡就会让它从旧框滑过去。
 *
 * 记的时候连同要换成的状态一起记，新元素是那个状态才滑：不按时间猜命令有没有落地，
 * 机器再忙也不会错过；命令被拒时由调用方 {@link LayerTransitions.forget}。
 */
export class LayerTransitions {
  private readonly moves = new Map<CardId, RememberedMove>();

  /** 换状态前调：记下这张卡此刻在屏幕上的框，和它要换成的状态。 */
  remember(cardId: CardId, element: Element, status: CardStatus): void {
    this.moves.set(cardId, { box: element.getBoundingClientRect(), status });
  }

  /** 换状态的命令被拒了：卡还在原来那一层，不用滑。 */
  forget(cardId: CardId): void {
    this.moves.delete(cardId);
  }

  /** 卡的元素挂上时调：它正是记下的那个新状态，就从换层前的框滑到现在的位置。 */
  play(cardId: CardId, element: HTMLElement, status: CardStatus): void {
    const remembered = this.moves.get(cardId);
    if (remembered?.status !== status) {
      return;
    }
    this.moves.delete(cardId);
    const from = remembered.box;
    const to = element.getBoundingClientRect();
    const { style } = element;
    const settled = { left: style.left, top: style.top, width: style.width, height: style.height };
    const ownTransition = style.transition;
    style.transition = NO_TRANSITION;
    style.left = `${Number.parseFloat(settled.left) + from.left - to.left}px`;
    style.top = `${Number.parseFloat(settled.top) + from.top - to.top}px`;
    style.width = `${from.width}px`;
    style.height = `${from.height}px`;
    // 读一次布局，浏览器才把旧框记成过渡的起点
    element.getBoundingClientRect();
    style.transition = ownTransition;
    Object.assign(style, settled);
  }
}

import { describe, expect, test } from 'vitest';
import { cardIdSchema } from '@openatelier/client-core';
import { LayerTransitions } from './layer-transitions.ts';

const CARD = cardIdSchema.parse('card_moving');

/** 一个带 left、top 过渡的元素，摆在 `left` 像素处。 */
function placedElement(left: number): HTMLElement {
  const element = document.createElement('div');
  Object.assign(element.style, {
    position: 'absolute',
    left: `${left}px`,
    top: '0px',
    width: '100px',
    height: '50px',
    transition: 'left 10s linear, top 10s linear',
  });
  document.body.append(element);
  return element;
}

function runningTransitionsOf(element: HTMLElement): string[] {
  return element
    .getAnimations()
    .filter((animation): animation is CSSTransition => animation instanceof CSSTransition)
    .map((animation) => animation.transitionProperty);
}

describe('换层的过渡', () => {
  test('记过换层前的框：新元素是记下的那个状态，就从旧框滑到自己的位置，样式最后还是自己的', () => {
    const transitions = new LayerTransitions();
    const before = placedElement(20);
    transitions.remember(CARD, before, 'pinned');
    before.remove();
    const after = placedElement(300);
    transitions.play(CARD, after, 'pinned');
    expect(runningTransitionsOf(after)).toContain('left');
    expect(after.style.left).toBe('300px');
    expect(after.getBoundingClientRect().left).toBeLessThan(300);
    after.remove();
  });

  test('新元素不是记下的那个状态、命令被拒后忘掉了、已经滑过一次的，都不再滑', () => {
    const transitions = new LayerTransitions();
    const source = placedElement(20);
    transitions.remember(CARD, source, 'floating');
    const otherStatus = placedElement(300);
    transitions.play(CARD, otherStatus, 'pinned');
    expect(runningTransitionsOf(otherStatus)).toEqual([]);
    transitions.forget(CARD);
    const afterRejected = placedElement(300);
    transitions.play(CARD, afterRejected, 'floating');
    expect(runningTransitionsOf(afterRejected)).toEqual([]);
    transitions.remember(CARD, source, 'normal');
    const first = placedElement(100);
    transitions.play(CARD, first, 'normal');
    const second = placedElement(500);
    transitions.play(CARD, second, 'normal');
    expect(runningTransitionsOf(second)).toEqual([]);
    for (const element of [source, otherStatus, afterRejected, first, second]) {
      element.remove();
    }
  });
});

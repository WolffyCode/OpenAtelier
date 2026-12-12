import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { beginPointerDrag, type DragHandlers } from './pointer-drag.ts';

interface Point {
  readonly x: number;
  readonly y: number;
}

// Chromium 里鼠标的指针 id 是 1：合成事件用它，setPointerCapture 才不报错
const MOUSE_POINTER_ID = 1;

function firePointer(type: string, target: EventTarget, point: Point): void {
  const init = { bubbles: true, pointerId: MOUSE_POINTER_ID, isPrimary: true, button: 0 };
  target.dispatchEvent(new PointerEvent(type, { ...init, clientX: point.x, clientY: point.y }));
}

// 产品代码里的阈值，没有导出，照它写死
const DRAG_THRESHOLD_PX = 4;
const RIGHT_BUTTON = 2;
const OTHER_POINTER_ID = 7;
const START: Point = { x: 100, y: 100 };

function spyHandlers(): {
  readonly handlers: DragHandlers;
  readonly calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    handlers: {
      start: () => calls.push('start'),
      move: () => calls.push('move'),
      drop: () => calls.push('drop'),
      cancel: () => calls.push('cancel'),
    },
  };
}

/** 一个挂在页面上的元素，当作被按下的那个目标；测试结束时移掉。 */
function pressTarget(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  onTestFinished(() => element.remove());
  return element;
}

function startDrag(handlers: DragHandlers, button = 0): HTMLElement {
  const target = pressTarget();
  beginPointerDrag(
    { pointerId: 1, button, clientX: START.x, clientY: START.y, currentTarget: target },
    handlers,
  );
  return target;
}

describe('开始跟踪拖动', () => {
  test('移动不到 4 像素不算拖：松手时什么都不调，当成一次普通的点击', () => {
    const { handlers, calls } = spyHandlers();
    startDrag(handlers);
    firePointer('pointermove', window, { x: START.x + DRAG_THRESHOLD_PX - 1, y: START.y });
    firePointer('pointerup', window, { x: START.x + DRAG_THRESHOLD_PX - 1, y: START.y });
    expect(calls).toEqual([]);
  });

  test('越过 4 像素才开始：先 start 再 move，松手时 drop', () => {
    const { handlers, calls } = spyHandlers();
    startDrag(handlers);
    firePointer('pointermove', window, { x: START.x + DRAG_THRESHOLD_PX, y: START.y });
    firePointer('pointermove', window, { x: START.x + 40, y: START.y });
    firePointer('pointerup', window, { x: START.x + 40, y: START.y });
    expect(calls).toEqual(['start', 'move', 'move', 'drop']);
  });

  test('右键按下不跟踪', () => {
    const { handlers, calls } = spyHandlers();
    startDrag(handlers, RIGHT_BUTTON);
    firePointer('pointermove', window, { x: START.x + 40, y: START.y });
    firePointer('pointerup', window, { x: START.x + 40, y: START.y });
    expect(calls).toEqual([]);
  });

  test('别的指针（另一根手指）的事件不管', () => {
    const { handlers, calls } = spyHandlers();
    startDrag(handlers);
    const otherPointer = new PointerEvent('pointermove', {
      bubbles: true,
      pointerId: OTHER_POINTER_ID,
      clientX: START.x + 40,
      clientY: START.y,
    });
    window.dispatchEvent(otherPointer);
    window.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: OTHER_POINTER_ID }),
    );
    expect(calls).toEqual([]);
    firePointer('pointermove', window, { x: START.x + 40, y: START.y });
    expect(calls).toEqual(['start', 'move']);
    firePointer('pointerup', window, { x: START.x + 40, y: START.y });
    expect(calls).toEqual(['start', 'move', 'drop']);
  });

  test('指针被系统收走（pointercancel）时按取消处理', () => {
    const { handlers, calls } = spyHandlers();
    startDrag(handlers);
    firePointer('pointermove', window, { x: START.x + 40, y: START.y });
    firePointer('pointercancel', window, { x: START.x + 40, y: START.y });
    expect(calls).toEqual(['start', 'move', 'cancel']);
    firePointer('pointermove', window, { x: START.x + 80, y: START.y });
    expect(calls).toEqual(['start', 'move', 'cancel']);
  });

  test('还没开始拖就被收走：不调 cancel', () => {
    const { handlers, calls } = spyHandlers();
    startDrag(handlers);
    firePointer('pointercancel', window, START);
    expect(calls).toEqual([]);
  });

  test('拖动中按 Esc：按取消处理，并吞掉紧接着那次点击', () => {
    const { handlers, calls } = spyHandlers();
    const target = startDrag(handlers);
    firePointer('pointermove', window, { x: START.x + 40, y: START.y });
    const clicked = vi.fn<() => void>();
    target.addEventListener('click', clicked);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(calls).toEqual(['start', 'move', 'cancel']);
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(clicked).not.toHaveBeenCalled();
  });

  test('没开始拖时按 Esc 不管，交给别人处理', () => {
    const { handlers, calls } = spyHandlers();
    startDrag(handlers);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    window.dispatchEvent(escape);
    expect(calls).toEqual([]);
    expect(escape.cancelBubble).toBe(false);
    // 松手把这次跟踪收掉，免得它的监听器留到下一条测试
    firePointer('pointerup', window, START);
  });

  test('开拖距离给 0（浮岛的握把，需求 0195）：挪 1 像素就开始拖', () => {
    const { handlers, calls } = spyHandlers();
    beginPointerDrag(
      { pointerId: 1, button: 0, clientX: START.x, clientY: START.y, currentTarget: pressTarget() },
      handlers,
      { startDistance: 0 },
    );
    firePointer('pointermove', window, { x: START.x + 1, y: START.y });
    firePointer('pointerup', window, { x: START.x + 1, y: START.y });
    expect(calls).toEqual(['start', 'move', 'drop']);
  });

  test('只认给的那个键：中键拖要写明 button', () => {
    const { handlers, calls } = spyHandlers();
    const middle = { pointerId: 1, button: 1, clientX: START.x, clientY: START.y };
    beginPointerDrag({ ...middle, currentTarget: pressTarget() }, handlers);
    beginPointerDrag({ ...middle, currentTarget: pressTarget() }, handlers, { button: 1 });
    firePointer('pointermove', window, { x: START.x + 40, y: START.y });
    firePointer('pointerup', window, { x: START.x + 40, y: START.y });
    expect(calls).toEqual(['start', 'move', 'drop']);
  });

  test('按下的目标不是元素（比如 window）时也能跟踪，只是不抓指针', () => {
    const { handlers, calls } = spyHandlers();
    beginPointerDrag(
      { pointerId: 1, button: 0, clientX: START.x, clientY: START.y, currentTarget: window },
      handlers,
    );
    firePointer('pointermove', window, { x: START.x + 40, y: START.y });
    firePointer('pointerup', window, { x: START.x + 40, y: START.y });
    expect(calls).toEqual(['start', 'move', 'drop']);
  });
});

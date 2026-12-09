import type { CanvasId } from '@openatelier/sdk';
import { useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { beginPointerDrag } from '../drag/pointer-drag.ts';

/** 松手后落在哪：去掉被拖的那张之后的第几个位置，以及插入线在列表内容里的纵坐标。 */
interface DropSlot {
  readonly index: number;
  readonly lineTop: number;
}

/** 正在拖的那一行；指针还没动到能算出落点时 `slot` 是 `null`。 */
export interface CanvasListDrag {
  readonly canvasId: CanvasId;
  readonly slot: DropSlot | null;
}

/** 画布列表的每一行带着 `data-canvas-id`，拖动时靠它找出别的行。 */
const CANVAS_ROW_SELECTOR = '[data-canvas-id]';
// 插入线（高 2）压在两行交界处，照原型
const LINE_ABOVE_NEXT_PX = 1;
const LINE_BELOW_LAST_PX = 1;
const MIDPOINT_DIVISOR = 2;

// 指针越过了哪几行的中线，就排在它们后面
function dropSlotOf(list: HTMLElement, canvasId: CanvasId, pointerY: number): DropSlot {
  const otherBoxes = [...list.querySelectorAll<HTMLElement>(CANVAS_ROW_SELECTOR)]
    .filter((row) => row.dataset['canvasId'] !== canvasId)
    .map((row) => row.getBoundingClientRect());
  const index = otherBoxes.filter(
    (box) => box.top + box.height / MIDPOINT_DIVISOR < pointerY,
  ).length;
  const contentTop = list.getBoundingClientRect().top - list.scrollTop;
  const boxAfterSlot = otherBoxes[index];
  const lastBox = otherBoxes.at(-1);
  const lineY =
    boxAfterSlot === undefined
      ? (lastBox?.bottom ?? contentTop) + LINE_BELOW_LAST_PX
      : boxAfterSlot.top - LINE_ABOVE_NEXT_PX;
  return { index, lineTop: lineY - contentTop };
}

/**
 * 在画布列表里上下拖一行调整顺序（需求 0196）。拖动中只改界面上的临时状态，松手才调 `onDrop`；按 Esc 取消。
 * `listRef` 是装着各行的那个列表，插入线也画在它里面。
 */
export function useCanvasListDrag(
  listRef: RefObject<HTMLElement | null>,
  onDrop: (canvasId: CanvasId, index: number) => void,
): {
  readonly drag: CanvasListDrag | null;
  readonly startDrag: (event: ReactPointerEvent<HTMLElement>, canvasId: CanvasId) => void;
} {
  const [drag, setDrag] = useState<CanvasListDrag | null>(null);
  const startDrag = (event: ReactPointerEvent<HTMLElement>, canvasId: CanvasId): void => {
    let slot: DropSlot | null = null;
    beginPointerDrag(event, {
      start: () => setDrag({ canvasId, slot: null }),
      move: (moveEvent) => {
        const list = listRef.current;
        if (list === null) {
          return;
        }
        slot = dropSlotOf(list, canvasId, moveEvent.clientY);
        setDrag({ canvasId, slot });
      },
      drop: () => {
        setDrag(null);
        if (slot !== null) {
          onDrop(canvasId, slot.index);
        }
      },
      cancel: () => setDrag(null),
    });
  };
  return { drag, startDrag };
}

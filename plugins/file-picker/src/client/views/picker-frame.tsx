// 选择器的外框（需求 0060）：拖右边、下边、右下角改大小，松手时记下，双击右下角回到默认大小。弹框在窗口正中，
// 拖一边时两边一起长，被拖的那条边才跟得上手。最小 640×400，最大是窗口四周各留 20（跟弹层一样）；窗口变小了由样式缩到放得下。
// 按像素拖，记的是占窗口的比例（需求 0220）：换个大小的窗口打开，看着还是一样大的一块
import { useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import type { PickerSize } from '../../shared/index.ts';
import { useTextContext, type PickerHandle } from './picker-hooks.ts';
import styles from './picker.module.css';

const MIN_WIDTH = 640;
const MIN_HEIGHT = 400;
// 弹层四周各留 20
const WINDOW_MARGIN = 40;
// 弹框在正中：被拖的那条边挪 1，弹框要长 2
const CENTERED_GROWTH = 2;
const PRIMARY_BUTTON = 0;

type Edge = 'right' | 'bottom' | 'corner';

const EDGES: readonly Edge[] = ['right', 'bottom', 'corner'];
const HANDLE_CLASSES: Readonly<Record<Edge, string | undefined>> = {
  right: styles.resizeRight,
  bottom: styles.resizeBottom,
  corner: styles.resizeCorner,
};

const PERCENT = 100;

/** 拖的时候按像素算。 */
interface PixelSize {
  readonly width: number;
  readonly height: number;
}

interface DragStart {
  readonly edge: Edge;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function clampSize(size: PixelSize): PixelSize {
  const maxWidth = window.innerWidth - WINDOW_MARGIN;
  const maxHeight = window.innerHeight - WINDOW_MARGIN;
  return {
    width: Math.round(Math.min(Math.max(size.width, MIN_WIDTH), maxWidth)),
    height: Math.round(Math.min(Math.max(size.height, MIN_HEIGHT), maxHeight)),
  };
}

function sizeAfter(
  start: DragStart,
  pointer: { readonly x: number; readonly y: number },
): PixelSize {
  const grownWidth = start.width + (pointer.x - start.x) * CENTERED_GROWTH;
  const grownHeight = start.height + (pointer.y - start.y) * CENTERED_GROWTH;
  return clampSize({
    width: start.edge === 'bottom' ? start.width : grownWidth,
    height: start.edge === 'right' ? start.height : grownHeight,
  });
}

function ratioOfWindow(size: PixelSize): PickerSize {
  return { width: size.width / window.innerWidth, height: size.height / window.innerHeight };
}

function styleOf(size: PickerSize | null): CSSProperties | undefined {
  if (size === null) {
    return undefined;
  }
  // 宽高经样式变量交给 .picker，取整、最小、最大的规矩写在样式里
  const variables: Record<string, string> = {
    '--picker-width': `${String(size.width * PERCENT)}vw`,
    '--picker-height': `${String(size.height * PERCENT)}vh`,
  };
  return variables;
}

/** 选择器的外框：里面是整个选择器，边上是改大小的把手。 */
export function PickerFrame(props: {
  readonly model: PickerHandle;
  readonly savedSize: PickerSize | null;
  readonly children: ReactNode;
}): ReactNode {
  const { model } = props;
  const { text } = useTextContext();
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  // 拖的时候、刚松手还没写回状态时用它，写回以后跟记下的一样
  const [dragged, setDragged] = useState<PickerSize | null>(null);
  const startDrag = (edge: Edge, event: PointerEvent<HTMLDivElement>): void => {
    if (frame === null || event.button !== PRIMARY_BUTTON) {
      return;
    }
    // 不让按下去选中文字；拖到把手外面也接着跟，所以听在 window 上
    event.preventDefault();
    const { width, height } = frame.getBoundingClientRect();
    const start: DragStart = { edge, x: event.clientX, y: event.clientY, width, height };
    let latest = clampSize({ width, height });
    const move = (moveEvent: globalThis.PointerEvent): void => {
      latest = sizeAfter(start, { x: moveEvent.clientX, y: moveEvent.clientY });
      setDragged(ratioOfWindow(latest));
    };
    const finish = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      void model.dispatch('setSize', { size: ratioOfWindow(latest) });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };
  const reset = (): void => {
    setDragged(null);
    void model.dispatch('setSize', { size: null });
  };
  return (
    <div ref={setFrame} className={styles.picker} style={styleOf(dragged ?? props.savedSize)}>
      {props.children}
      {EDGES.map((edge) => (
        <div
          key={edge}
          aria-hidden
          className={HANDLE_CLASSES[edge]}
          title={edge === 'corner' ? text.resize : undefined}
          onPointerDown={(event) => startDrag(edge, event)}
          onDoubleClick={edge === 'corner' ? reset : undefined}
        />
      ))}
    </div>
  );
}

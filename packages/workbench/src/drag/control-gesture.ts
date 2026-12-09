import { useEffect, type RefObject } from 'react';
import {
  beginPointerDrag,
  swallowNextClick,
  type DragHandlers,
  type PointerDown,
} from './pointer-drag.ts';

// 浏览器发右键事件时 button 是 2
const SECONDARY_BUTTON = 2;
const CONTROL_KEY = 'Control';

// ⌃ 按下归外壳（需求 0188，设计第 11.2 节）：拖出 4 像素是拖（挪卡、平移画布），没拖出去就松手是右键。
// Mac 上浏览器在按下那一刻就发了右键事件（contextmenu），这里先压住，松手时原样补发给按下的那个元素，
// 卡里组件自己的右键菜单照样弹；跟着的那次点击吞掉，⌃ 点目录树的文件不会打开文件。

/** ⌃ 按下时的指针信息：比拖动多要按下的元素，没拖出去时右键补发给它。 */
interface ControlDown extends PointerDown {
  readonly target: EventTarget;
  preventDefault(): void;
  stopPropagation(): void;
}

/** 补发一次右键：有压住的就照它的坐标发给它原来的元素，没有（浏览器没发）就按按下的地方发给按下的元素。 */
function replayContextMenu(held: MouseEvent | undefined, down: ControlDown): void {
  const target = held?.target ?? down.target;
  const replay = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: held?.clientX ?? down.clientX,
    clientY: held?.clientY ?? down.clientY,
    ctrlKey: true,
    button: held?.button ?? SECONDARY_BUTTON,
  });
  target.dispatchEvent(replay);
}

/**
 * 从一次 ⌃ 按下开始：先把这次按下拦在外壳（组件收不到 pointerdown，也不会有随后的 mousedown），压住浏览器发的右键；
 * 拖出去了交给 `handlers` 照常拖，没拖出去就补发右键、吞掉跟着的点击。
 */
export function beginControlGesture(down: ControlDown, handlers: DragHandlers): void {
  down.stopPropagation();
  // pointerdown 上 preventDefault：浏览器不再补发兼容的 mousedown / mouseup，焦点和选字也不动
  down.preventDefault();
  let held: MouseEvent | undefined;
  const holdContextMenu = (event: MouseEvent): void => {
    // 补发的那次不是浏览器发的，放过去
    if (!event.isTrusted) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    held = event;
  };
  const release = (): void => {
    window.removeEventListener('contextmenu', holdContextMenu, { capture: true });
    window.removeEventListener('pointercancel', release, { capture: true });
  };
  window.addEventListener('contextmenu', holdContextMenu, { capture: true });
  // 还没拖出去指针就被系统收走：没有松手，也要撤掉
  window.addEventListener('pointercancel', release, { capture: true });
  beginPointerDrag(down, {
    ...handlers,
    start: (event) => {
      release();
      handlers.start(event);
    },
    cancel: () => {
      release();
      handlers.cancel();
    },
    click: () => {
      release();
      swallowNextClick();
      replayContextMenu(held, down);
    },
  });
}

/**
 * 按住 ⌃ 时在画布区上标 `data-control-held`：卡上的指针变成小手，提示能拖（设计第 11.6 节第 3 条）。
 * 窗口失焦时清掉，免得松开 ⌃ 的那一下没收到、一直是小手。
 */
export function useControlHeldMarker(areaRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const mark = (isHeld: boolean): void => {
      const area = areaRef.current;
      if (area === null) {
        return;
      }
      if (isHeld) {
        area.dataset.controlHeld = 'true';
      } else {
        Reflect.deleteProperty(area.dataset, 'controlHeld');
      }
    };
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === CONTROL_KEY) {
        mark(event.type === 'keydown');
      }
    };
    const clear = (): void => mark(false);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', handleKey);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', handleKey);
      window.removeEventListener('blur', clear);
    };
  }, [areaRef]);
}

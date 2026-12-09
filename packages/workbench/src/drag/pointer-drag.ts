/** 左键。 */
export const PRIMARY_BUTTON = 0;
/** 中键：画布上按住中键拖是平移（需求 0186）。 */
export const MIDDLE_BUTTON = 1;

/** 一次拖动的各个阶段。 */
export interface DragHandlers {
  /** 移动超过阈值、拖动真正开始时。 */
  readonly start: (event: PointerEvent) => void;
  readonly move: (event: PointerEvent) => void;
  readonly drop: (event: PointerEvent) => void;
  /** 按 Esc、指针被系统收走时：回到拖之前的样子。 */
  readonly cancel: () => void;
  /** 没拖出去就松手（普通的点击）；不给就什么都不做，交给浏览器照常发 click。 */
  readonly click?: ((event: PointerEvent) => void) | undefined;
}

/** 开始跟踪拖动所需的 pointerdown 信息（React 和原生的事件都满足）。 */
export interface PointerDown {
  readonly pointerId: number;
  readonly button: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly currentTarget: EventTarget;
}

// 按下后移动超过这么多像素才算开始拖；在这之前松手就是普通的点击（⌃ 按下时是右键，见 control-gesture.ts）
const DRAG_START_THRESHOLD_PX = 4;

/** 一次拖动认哪个键、挪多远才算开始。 */
interface DragOptions {
  /** 只认这个键按下的，默认左键。 */
  readonly button?: number | undefined;
  /** 挪出这么多像素才算开始拖，默认 4；浮岛的握把是 0，一动就算（需求 0195）。 */
  readonly startDistance?: number | undefined;
}

function swallowClick(event: MouseEvent): void {
  event.stopPropagation();
  event.preventDefault();
}

/** 拖完松手时浏览器还会补发一次 click，吞掉它，免得拖页签松手又触发了切页签。 */
export function swallowNextClick(): void {
  window.addEventListener('click', swallowClick, { capture: true, once: true });
  // 有的情况下浏览器不补发 click，下一轮就撤掉，免得吞掉用户真正的下一次点击
  setTimeout(() => window.removeEventListener('click', swallowClick, { capture: true }), 0);
}

/**
 * 页面里正拖着东西（卡、页签、缩放把手、画布、浮岛）时 body 上的标记：红绿灯那块和顶边的细条看到它就不当窗口拖动区。
 * Mac 客户端里指针一进窗口拖动区，系统就把鼠标拿走，页面收不到后面的移动和松手，拖动断掉（需求 0023，真鼠标实测）。
 * 样式在 window-chrome/window-chrome.module.css（需求 0197）。
 */
const DRAGGING_ATTRIBUTE = 'pointerDragging';

class PointerDragSession {
  private isStarted = false;
  private readonly captureTarget: Element | null;
  private readonly down: PointerDown;
  private readonly handlers: DragHandlers;
  private readonly startDistance: number;

  constructor(down: PointerDown, handlers: DragHandlers, startDistance: number) {
    this.down = down;
    this.handlers = handlers;
    this.startDistance = startDistance;
    this.captureTarget = down.currentTarget instanceof Element ? down.currentTarget : null;
  }

  listen(): void {
    window.addEventListener('pointermove', this.handleMove);
    window.addEventListener('pointerup', this.handleUp);
    window.addEventListener('pointercancel', this.handleCancel);
    window.addEventListener('keydown', this.handleKey, true);
  }

  private readonly handleMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.down.pointerId) {
      return;
    }
    if (!this.isStarted) {
      const distance = Math.hypot(
        event.clientX - this.down.clientX,
        event.clientY - this.down.clientY,
      );
      if (distance < this.startDistance) {
        return;
      }
      this.isStarted = true;
      document.body.dataset[DRAGGING_ATTRIBUTE] = 'true';
      // 按下的元素可能在这之前已经被摘掉了（卡片被关掉、画布切走）：那就不捕获，照常拖
      if (this.captureTarget?.isConnected === true) {
        this.captureTarget.setPointerCapture(this.down.pointerId);
      }
      this.handlers.start(event);
    }
    this.handlers.move(event);
  };

  private readonly handleUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.down.pointerId) {
      return;
    }
    this.finish();
    if (this.isStarted) {
      swallowNextClick();
      this.handlers.drop(event);
      return;
    }
    this.handlers.click?.(event);
  };

  private readonly handleCancel = (): void => {
    this.finish();
    if (this.isStarted) {
      this.handlers.cancel();
    }
  };

  private readonly handleKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.isStarted) {
      event.stopPropagation();
      swallowNextClick();
      this.handleCancel();
    }
  };

  private finish(): void {
    Reflect.deleteProperty(document.body.dataset, DRAGGING_ATTRIBUTE);
    window.removeEventListener('pointermove', this.handleMove);
    window.removeEventListener('pointerup', this.handleUp);
    window.removeEventListener('pointercancel', this.handleCancel);
    window.removeEventListener('keydown', this.handleKey, true);
    if (
      this.captureTarget?.isConnected === true &&
      this.captureTarget.hasPointerCapture(this.down.pointerId)
    ) {
      this.captureTarget.releasePointerCapture(this.down.pointerId);
    }
  }
}

/** 页面里是不是正拖着东西（卡、页签、缩放把手、画布）：外壳的快捷键这时不做事（需求 0025）。 */
export function isPointerDragging(): boolean {
  return document.body.dataset[DRAGGING_ATTRIBUTE] === 'true';
}

/**
 * 从一次 pointerdown 开始跟踪拖动：移动超过阈值才捕获指针并调 `start`。只认 `options.button` 那个键（默认左键）按下的。
 * 在阈值之前捕获指针，pointerup 会改投到捕获的元素上，普通的点击、双击就找不到自己的目标了。
 */
export function beginPointerDrag(
  down: PointerDown,
  handlers: DragHandlers,
  options: DragOptions = {},
): void {
  if (down.button !== (options.button ?? PRIMARY_BUTTON)) {
    return;
  }
  const startDistance = options.startDistance ?? DRAG_START_THRESHOLD_PX;
  // 会话靠自己在 window 上登记的监听器活着，松手或取消时自己撤掉
  new PointerDragSession(down, handlers, startDistance).listen();
}

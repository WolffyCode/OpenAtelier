// 「这次打开是不是用户亲手点、按出来的」（需求 0190，设计第 3.9 节）：是的话镜头跟过去，不是（agent 在后台开的）
// 镜头不动、画布边上出提示。不用浏览器的 navigator.userActivation：它在点击、打字以后 5 秒内都算数，
// 你在对话框里打着字，agent 开了个文件，镜头就跑了。这里只认最近 1 秒内的真点击和按键，打字不算
const GESTURE_WINDOW_MS = 1000;
const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const SPACE = ' ';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.isContentEditable || EDITABLE_TAGS.has(target.tagName);
}

/**
 * 打字：在能打字的地方按不带 ⌘ ⌃ ⌥ 的键（含回车，对话框里回车是发消息，agent 隔一会儿才开文件），
 * 或者在哪都打出一个字符（目录树里按字母跳到那一行也算打字）。⌘ 这类组合键、目录树上的回车和方向键不算；
 * 不在能打字的地方按空格也不算：焦点在按钮、链接、树的一行上，空格跟回车一样是「点它」。
 */
function isTyping(event: KeyboardEvent): boolean {
  const hasCommandModifier = event.metaKey || event.ctrlKey || event.altKey;
  if (hasCommandModifier) {
    return false;
  }
  if (isEditableTarget(event.target)) {
    return true;
  }
  const isPrintable = event.key.length === 1;
  return isPrintable && event.key !== SPACE;
}

/**
 * 在 `target`（一般是 window）的捕获阶段记下最近一次真点击、真按键的时刻；脚本发出来的事件（`isTrusted` 为假）不算。
 * 返回「此刻是不是在 1 秒以内」的问法和卸掉监听的函数。
 */
export function trackUserGestures(target: EventTarget): {
  readonly isUserGesture: () => boolean;
  readonly dispose: () => void;
} {
  let lastGestureAt = Number.NEGATIVE_INFINITY;
  const handlePointer = (event: Event): void => {
    if (event.isTrusted) {
      lastGestureAt = performance.now();
    }
  };
  const handleKeyDown = (event: Event): void => {
    if (event.isTrusted && event instanceof KeyboardEvent && !isTyping(event)) {
      lastGestureAt = performance.now();
    }
  };
  // 松手也记一次：按住超过 1 秒才松手的点击，生效时已经过了按下那一刻 1 秒
  target.addEventListener('pointerdown', handlePointer, { capture: true });
  target.addEventListener('pointerup', handlePointer, { capture: true });
  target.addEventListener('keydown', handleKeyDown, { capture: true });
  return {
    isUserGesture: () => performance.now() - lastGestureAt <= GESTURE_WINDOW_MS,
    dispose: () => {
      target.removeEventListener('pointerdown', handlePointer, { capture: true });
      target.removeEventListener('pointerup', handlePointer, { capture: true });
      target.removeEventListener('keydown', handleKeyDown, { capture: true });
    },
  };
}

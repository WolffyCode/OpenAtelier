/** 输入框里按的键该做的事；`null` 是交给输入框自己（打字、⇧↩ 换行），不拦。 */
export type ComposerKeyAction =
  'send' | 'queue' | 'stop' | 'closePopover' | 'blur' | 'recallLast' | null;

/** 按键和当时输入区的样子。 */
export interface ComposerKeyInput {
  readonly key: string;
  readonly isShift: boolean;
  readonly isControl: boolean;
  readonly isMeta: boolean;
  readonly isAlt: boolean;
  /** 输入法正在拼字：这时的 ↩、Esc 归输入法。 */
  readonly isComposing: boolean;
  readonly isRunning: boolean;
  readonly isTextEmpty: boolean;
  readonly hasPopover: boolean;
}

const ENTER = 'Enter';
const ESCAPE = 'Escape';
const ARROW_UP = 'ArrowUp';
const NO_MODIFIER = '';
const CONTROL_ONLY = 'Control';

/** 按下的修饰键，写成 `Meta+Control` 这样；没按为空串。 */
function modifiersOf(input: ComposerKeyInput): string {
  const pressed = [
    input.isMeta && 'Meta',
    input.isControl && 'Control',
    input.isAlt && 'Alt',
    input.isShift && 'Shift',
  ];
  return pressed.filter((name) => name !== false).join('+');
}

// ⇧↩ 是换行、⌘↩ 是外壳的全屏键，都不拦
function enterAction(input: ComposerKeyInput, modifiers: string): ComposerKeyAction {
  if (modifiers === NO_MODIFIER) {
    return 'send';
  }
  if (modifiers !== CONTROL_ONLY) {
    return null;
  }
  return input.isRunning ? 'queue' : 'send';
}

function escapeAction(input: ComposerKeyInput): ComposerKeyAction {
  if (input.hasPopover) {
    return 'closePopover';
  }
  return input.isRunning ? 'stop' : 'blur';
}

/**
 * 输入框的按键表，照内部引擎的输入框：↩ 发（运行中是插话），⌃↩ 运行中排队（引擎是 ⌘↩，外壳占了），
 * Esc 先关弹层、再停止、最后离开输入框，输入框空着按 ↑ 翻出上一条发过的。
 */
export function composerKeyAction(input: ComposerKeyInput): ComposerKeyAction {
  if (input.isComposing) {
    return null;
  }
  const modifiers = modifiersOf(input);
  if (input.key === ENTER) {
    return enterAction(input, modifiers);
  }
  if (input.key === ESCAPE) {
    return escapeAction(input);
  }
  const isRecall = input.key === ARROW_UP && modifiers === NO_MODIFIER && input.isTextEmpty;
  return isRecall ? 'recallLast' : null;
}

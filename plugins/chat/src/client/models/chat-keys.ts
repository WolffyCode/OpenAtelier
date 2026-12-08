/** 输入框里按的键该做的事；`null` 是交给输入框自己（打字、⇧↩ 换行），不拦。 */
export type ComposerKeyAction = 'send' | 'stop' | 'closePopover' | 'blur' | 'recallLast' | null;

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

/**
 * agent对话框声明的「排队」的默认键（需求 0045）：运行中排到这一轮之后，没在跑时就是发。内部引擎用 ⌘↩，那是外壳的全屏键。
 */
export const QUEUE_SHORTCUT_KEYS = ['Ctrl+Enter'] as const;

/** agent对话框声明的「选模型」的默认键：打开选模型的弹层，停在模型那一栏。 */
export const PICK_MODEL_SHORTCUT_KEYS = ['Mod+/'] as const;

const ENTER = 'Enter';
const ESCAPE = 'Escape';
const ARROW_UP = 'ArrowUp';
const NO_MODIFIER = '';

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

function escapeAction(input: ComposerKeyInput): ComposerKeyAction {
  if (input.hasPopover) {
    return 'closePopover';
  }
  return input.isRunning ? 'stop' : 'blur';
}

/**
 * 输入框自己的按键表，照内部引擎的输入框：↩ 发（运行中是插话），Esc 先关弹层、再停止、最后离开输入框，
 * 输入框空着按 ↑ 翻出上一条发过的。运行中排队是 agent对话框声明的快捷键（{@link QUEUE_SHORTCUT_KEYS}），不在这里。
 */
export function composerKeyAction(input: ComposerKeyInput): ComposerKeyAction {
  if (input.isComposing) {
    return null;
  }
  const modifiers = modifiersOf(input);
  // ⇧↩ 是换行、⌘↩ 是外壳的全屏键、⌃↩ 是 agent对话框声明的快捷键（排队），都不拦
  if (input.key === ENTER) {
    return modifiers === NO_MODIFIER ? 'send' : null;
  }
  if (input.key === ESCAPE) {
    return escapeAction(input);
  }
  const isRecall = input.key === ARROW_UP && modifiers === NO_MODIFIER && input.isTextEmpty;
  return isRecall ? 'recallLast' : null;
}

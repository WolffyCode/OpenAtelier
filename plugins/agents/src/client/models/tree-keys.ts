import { matchesShortcut, type KeyPress } from '@openatelier/sdk';

// 树卡里视图自己认的键：焦点在哪一层就只由那一层认，认下的键不再往外传。从里到外是搜索框、弹出的菜单、树的行。
// 声明成快捷键的那些（TREE_SHORTCUT_KEYS）由外壳的按键分发先找，轮不到这里

/** 光标在搜索框里时认的键。 */
export const SEARCH_BOX_KEYS = {
  previous: ['ArrowUp'],
  next: ['ArrowDown'],
  open: ['Enter'],
  escape: ['Escape'],
} as const;

/** 光标在改名框里时认的键；别的键只管打字。 */
export const RENAME_BOX_KEYS = {
  commit: ['Enter'],
  cancel: ['Escape'],
} as const;

/** 「停止并归档？」开着时认的键；↩ 由聚焦的按钮自己处理。 */
export const CONFIRM_BAR_KEYS = { cancel: ['Escape'] } as const;

/** 菜单开着时认的键；按字母选菜单项另外认。 */
export const MENU_KEYS = {
  previous: ['ArrowUp'],
  next: ['ArrowDown'],
  choose: ['Enter'],
  close: ['Escape'],
} as const;

/** 焦点在某一行时视图自己认的键：在行之间走、展开收起、打开；这些是列表本身的操作方式，不进快捷键模型。 */
export const ROW_KEYS = {
  previous: ['ArrowUp'],
  next: ['ArrowDown'],
  expand: ['ArrowRight'],
  collapse: ['ArrowLeft'],
  open: ['Enter'],
  back: ['Escape'],
} as const;

/**
 * 树卡声明的快捷键的默认键（需求 0045），焦点在树卡里时算：搜索、新对话；后四条作用在选中的那一行上
 * （在新的对话卡中打开、停止这一轮回复、归档、打开这一行的菜单）。
 */
export const TREE_SHORTCUT_KEYS = {
  search: ['Mod+F'],
  newConversation: ['Mod+Shift+O'],
  openInNewCard: ['Shift+Enter'],
  stop: ['Mod+.'],
  archive: ['Mod+Backspace'],
  rowMenu: ['Shift+F10', 'ContextMenu'],
} as const;

type KeyTable = Readonly<Record<string, readonly string[]>>;

const SHIFT = 'Shift';
const COMBINATION_SEPARATOR = '+';

// sdk 认不带修饰键的写法时按打出来的字符认，按着 Shift 也算（`+` 本来就要按 Shift）。树里的方向键、回车
// 按着 Shift 是另外的意思（⇧↩ 在新的对话卡中打开、以后 ⇧↓ 连选），不能当成单按
function matchesBinding(binding: string, press: KeyPress): boolean {
  const isPlainKey = !binding.includes(COMBINATION_SEPARATOR);
  if (isPlainKey && press.getModifierState(SHIFT)) {
    return false;
  }
  return matchesShortcut(binding, press);
}

function isActionOf<Table extends KeyTable>(
  table: Table,
  action: string,
): action is keyof Table & string {
  return Object.hasOwn(table, action);
}

/** 这次按键在这一层是哪个动作；这一层不认时是 `undefined`，按键照旧往外传。 */
export function keyActionOf<Table extends KeyTable>(
  table: Table,
  press: KeyPress,
): (keyof Table & string) | undefined {
  return Object.keys(table)
    .filter((action) => isActionOf(table, action))
    .find((action) => (table[action] ?? []).some((binding) => matchesBinding(binding, press)));
}

/** 菜单开着时按的字母：一个不带 ⌘、Ctrl、Alt 的可见字符，大小写不论；不是时为 `undefined`。 */
export function menuLetterOf(press: KeyPress): string | undefined {
  const hasCommandModifier = ['Meta', 'Control', 'Alt'].some((modifier) =>
    press.getModifierState(modifier),
  );
  // 菜单项的字母都是 ASCII，按 UTF-16 长度判断就够了
  const isSingleCharacter = press.key.length === 1 && press.key.trim() !== '';
  return !hasCommandModifier && isSingleCharacter ? press.key.toUpperCase() : undefined;
}

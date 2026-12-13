import {
  effectiveKeys,
  isTextEditingShortcut,
  resolveShortcut,
  SHELL_SHORTCUT_OWNER,
  shortcutIdOf,
  type CatalogedShortcut,
  type DisplayText,
  type KeyboardSettings,
  type ShortcutGroup,
} from '@openatelier/sdk';
import { SETTINGS_COMMANDS } from '../page/settings-commands.ts';

/** 清单里的一条，连同它在哪一处。 */
export interface LocatedShortcut {
  readonly group: ShortcutGroup;
  readonly shortcut: CatalogedShortcut;
}

/** 现在有哪些快捷键、各是什么键。 */
export interface ShortcutContext {
  readonly groups: readonly ShortcutGroup[];
  readonly keyboard: KeyboardSettings;
}

/** 这个键为什么不能用。 */
export type RefusalReason = 'control-key' | 'full-screen' | 'needs-modifier' | 'text-editing';

/** 想用的键行不行：能用、已经是它的了、不能用、同一处有人用着。 */
export type KeyCheck =
  | { readonly kind: 'free' }
  | { readonly kind: 'already' }
  | { readonly kind: 'refused'; readonly reason: RefusalReason }
  | { readonly kind: 'taken'; readonly holder: CatalogedShortcut };

/**
 * 一个键跟别的快捷键撞上了，按下去归谁：
 * `covers-shell` 在这一处里归这一条，盖住外壳的；`covered-inside` 这一条是外壳的，在那一处里归那里的；
 * `blocks-inside` 这一条是全屏，哪里都先认它，那一处的按不出来；`blocked-by-full-screen` 反过来；
 * `duplicate` 同一处的两条用了一个键（手改出来的）。
 */
export interface KeyOverlap {
  readonly kind:
    'covers-shell' | 'covered-inside' | 'blocks-inside' | 'blocked-by-full-screen' | 'duplicate';
  readonly key: string;
  /** 在哪一处按。 */
  readonly place: DisplayText;
  /** 撞上的那一条叫什么。 */
  readonly other: DisplayText;
}

const FULL_SCREEN_ID = shortcutIdOf(SHELL_SHORTCUT_OWNER, 'toggleFullScreen');
// 设置自己的命令（搜索、回上一层）只在设置开着时管用（需求 0292）
const SETTINGS_ONLY_IDS: ReadonlySet<string> = new Set(
  Object.values(SETTINGS_COMMANDS).map(({ name }) => shortcutIdOf(SHELL_SHORTCUT_OWNER, name)),
);
// 列表、输入框、弹层自己要用的键，不带修饰键时不能拿走
const CONTROL_KEYS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Enter',
  'Escape',
  'Tab',
  'Space',
  'Backspace',
  'Delete',
]);
const COMMAND_MODIFIER = /(?:Meta|Ctrl|Alt)\+/;
const FUNCTION_KEY = /(?:^|\+)F\d+$/;

/** 设置自己的命令：只在设置开着时管用（需求 0292）。 */
export function isSettingsOnly(shortcut: CatalogedShortcut): boolean {
  return SETTINGS_ONLY_IDS.has(shortcut.id);
}

/**
 * 两条能不能同时生效（需求 0292）：设置自己的命令只在设置开着时管用，设置盖着时不做事的命令（`isCoverable`，画布的）那时
 * 不管用，这两种用一个键不算撞、改键时也不算被占。设置开着照样管用的（⌘,、全屏、⌘\）照旧算。
 */
function canWorkTogether(first: CatalogedShortcut, second: CatalogedShortcut): boolean {
  return !isApart(first, second) && !isApart(second, first);
}

// 一条只在设置开着时管用、另一条设置盖着时不做事
function isApart(one: CatalogedShortcut, other: CatalogedShortcut): boolean {
  return isSettingsOnly(one) && other.isCoverable === true;
}

/** 按完整 id 在清单里找一条；声明它的插件卸掉了就没有。 */
export function findShortcut(
  groups: readonly ShortcutGroup[],
  id: string,
): LocatedShortcut | undefined {
  for (const group of groups) {
    const shortcut = group.shortcuts.find((each) => each.id === id);
    if (shortcut !== undefined) {
      return { group, shortcut };
    }
  }
  return undefined;
}

/** 声明时给的默认键，按这个系统写全（`Mod` 展开）：恢复默认、「恢复默认：…」的提示都按它。 */
export function defaultKeysOf(
  shortcut: CatalogedShortcut,
  { platform }: KeyboardSettings,
): string[] {
  return shortcut.keys.map((key) => resolveShortcut(key, platform));
}

/** 生效的键，按这个系统写全（`Mod` 展开），好直接比、直接存；手改时写重了的只算一个。 */
export function keysOf(shortcut: CatalogedShortcut, keyboard: KeyboardSettings): readonly string[] {
  const keys = effectiveKeys(shortcut.id, shortcut.keys, keyboard.overrides);
  return [...new Set(keys.map((key) => resolveShortcut(key, keyboard.platform)))];
}

/** 这几个键是不是就是默认的那几个，先后也一样。 */
export function areDefaultKeys(
  keys: readonly string[],
  shortcut: CatalogedShortcut,
  keyboard: KeyboardSettings,
): boolean {
  const defaults = defaultKeysOf(shortcut, keyboard);
  return keys.length === defaults.length && keys.every((key, index) => key === defaults[index]);
}

/** 用户有没有改过这一条：生效的键跟默认的不一样。 */
export function isChanged(shortcut: CatalogedShortcut, keyboard: KeyboardSettings): boolean {
  return !areDefaultKeys(keysOf(shortcut, keyboard), shortcut, keyboard);
}

function refusalOf(
  key: string,
  target: LocatedShortcut,
  { groups, keyboard }: ShortcutContext,
): RefusalReason | undefined {
  if (CONTROL_KEYS.has(key)) {
    return 'control-key';
  }
  const fullScreen = findShortcut(groups, FULL_SCREEN_ID)?.shortcut;
  const isForFullScreen = target.shortcut.id === FULL_SCREEN_ID;
  const isFullScreenKey =
    fullScreen !== undefined && keysOf(fullScreen, keyboard).includes(key) && !isForFullScreen;
  if (isFullScreenKey) {
    return 'full-screen';
  }
  if (target.group.source !== 'shell') {
    return undefined;
  }
  if (!COMMAND_MODIFIER.test(key) && !FUNCTION_KEY.test(key)) {
    return 'needs-modifier';
  }
  return isTextEditingShortcut(key, keyboard.platform) ? 'text-editing' : undefined;
}

/** 这个键能不能加给这条快捷键；`key` 按这个系统写全了（`shortcutOf` 录出来的就是）。 */
export function checkKey(
  wanted: { readonly key: string; readonly target: LocatedShortcut },
  context: ShortcutContext,
): KeyCheck {
  const { key, target } = wanted;
  if (keysOf(target.shortcut, context.keyboard).includes(key)) {
    return { kind: 'already' };
  }
  const reason = refusalOf(key, target, context);
  if (reason !== undefined) {
    return { kind: 'refused', reason };
  }
  const holder = target.group.shortcuts.find(
    (each) =>
      keysOf(each, context.keyboard).includes(key) && canWorkTogether(each, target.shortcut),
  );
  return holder === undefined ? { kind: 'free' } : { kind: 'taken', holder };
}

function overlapKindOf(
  target: LocatedShortcut,
  other: LocatedShortcut,
): KeyOverlap['kind'] | undefined {
  if (!canWorkTogether(target.shortcut, other.shortcut)) {
    return undefined;
  }
  if (target.group.owner === other.group.owner) {
    return 'duplicate';
  }
  const ids = [target.shortcut.id, other.shortcut.id];
  const isShell = target.group.source === 'shell';
  const isOtherShell = other.group.source === 'shell';
  // 设置自己的命令管用时没有别的卡，撞不上组件里的键
  const hasSettingsOnly = [target.shortcut, other.shortcut].some(isSettingsOnly);
  if (isShell === isOtherShell || hasSettingsOnly) {
    return undefined;
  }
  if (ids.includes(FULL_SCREEN_ID)) {
    return isShell ? 'blocks-inside' : 'blocked-by-full-screen';
  }
  return isShell ? 'covered-inside' : 'covers-shell';
}

/** 这条快捷键的每个键跟别的撞上没有、撞上了归谁。先说别处的，再说同一处重复的。两个组件用同一个键互不相干，不算。 */
export function overlapsOf(
  target: LocatedShortcut,
  { groups, keyboard }: ShortcutContext,
): readonly KeyOverlap[] {
  const others = groups.flatMap((group) =>
    group.shortcuts
      .filter((shortcut) => shortcut.id !== target.shortcut.id)
      .map((shortcut): LocatedShortcut => ({ group, shortcut })),
  );
  const overlaps = keysOf(target.shortcut, keyboard).flatMap((key) =>
    others
      .filter((other) => keysOf(other.shortcut, keyboard).includes(key))
      .flatMap((other): KeyOverlap[] => {
        const kind = overlapKindOf(target, other);
        // 「在哪一处按」：一边是外壳时，说的是另一边那一处
        const place = target.group.source === 'shell' ? other.group : target.group;
        return kind === undefined
          ? []
          : [{ kind, key, place: place.title, other: other.shortcut.title }];
      }),
  );
  const isDuplicate = ({ kind }: KeyOverlap): boolean => kind === 'duplicate';
  return [
    ...overlaps.filter((overlap) => !isDuplicate(overlap)),
    ...overlaps.filter((overlap) => isDuplicate(overlap)),
  ];
}

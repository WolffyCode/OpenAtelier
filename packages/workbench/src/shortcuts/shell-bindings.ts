import {
  effectiveKeys,
  formatShortcut,
  SHELL_SHORTCUT_OWNER,
  SHELL_SHORTCUTS,
  shortcutIdOf,
  type ShellShortcut,
  type ShortcutBinding,
  type ShortcutOverrides,
} from '@openatelier/sdk';
import { useKeyboardSettings } from '@openatelier/ui';
import type { KernelRuntime } from '../workbench-context.ts';

// 外壳快捷键里不归画布的：全屏归窗口（Mac 客户端主进程在页面之前截下它，浏览器页面由 apps/web 处理，需求 0025）；设置的
// 两条（需求 0048）；藏起浮层归工作台，开着设置也能用（需求 0195）
const NOT_ON_CANVAS = [
  'toggleFullScreen',
  'openSettings',
  'searchSettings',
  'hideOverlays',
] as const;

/** 作用在画布上的外壳快捷键。 */
export type CanvasShortcut = Exclude<ShellShortcut, (typeof NOT_ON_CANVAS)[number]>;

function isCanvasShortcut(name: string): name is CanvasShortcut {
  const isShellShortcut = Object.hasOwn(SHELL_SHORTCUTS, name);
  return isShellShortcut && !NOT_ON_CANVAS.some((each) => each === name);
}

/** 作用在画布上的外壳快捷键，按 sdk 里登记的先后；设置盖着画布时它们截下、不做事。 */
export const CANVAS_SHORTCUTS: readonly CanvasShortcut[] =
  Object.keys(SHELL_SHORTCUTS).filter(isCanvasShortcut);

/** 外壳的一条快捷键放进某一层：生效的键按覆盖表算，接住时做 `run`。 */
export function shellBinding(
  shortcut: ShellShortcut,
  overrides: ShortcutOverrides,
  run: () => void,
): ShortcutBinding {
  const id = shortcutIdOf(SHELL_SHORTCUT_OWNER, shortcut);
  return { id, keys: effectiveKeys(id, SHELL_SHORTCUTS[shortcut].keys, overrides), run };
}

/**
 * 插件登记的全局快捷键（需求 0089），跟外壳的全局键放在同一层：生效的键按覆盖表算，接住时调登记的 `run`（出错只记日志）。
 */
export function pluginGlobalBindings(
  runtime: KernelRuntime,
  overrides: ShortcutOverrides,
): ShortcutBinding[] {
  return runtime.shortcuts.globalShortcuts().map((shortcut) => ({
    id: shortcut.id,
    keys: effectiveKeys(shortcut.id, shortcut.keys, overrides),
    run: () => shortcut.run(),
  }));
}

/**
 * 取快捷键显示用的字的函数（`⌘T`）：给一次要取好几条的地方用，比如拼菜单的每一项。`owner` 是外壳（{@link SHELL_SHORTCUT_OWNER}）
 * 或组件的 id，`defaultKeys` 是它声明的默认键；生效的键按覆盖表算，用户设成「不用」了是 `undefined`。
 */
export function useShortcutLabeler(): (
  owner: string,
  shortcut: string,
  defaultKeys: readonly string[],
) => string | undefined {
  const { platform, overrides } = useKeyboardSettings();
  return (owner, shortcut, defaultKeys) => {
    const [firstKey] = effectiveKeys(shortcutIdOf(owner, shortcut), defaultKeys, overrides);
    return firstKey === undefined ? undefined : formatShortcut(firstKey, platform);
  };
}

/** 外壳的一条快捷键生效的第一个键、按当前系统写好的字，按钮提示里用；用户设成「不用」了是 `undefined`。 */
export function useShellShortcutLabel(shortcut: ShellShortcut): string | undefined {
  return useShortcutLabeler()(SHELL_SHORTCUT_OWNER, shortcut, SHELL_SHORTCUTS[shortcut].keys);
}

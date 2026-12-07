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
import type { WorkbenchRuntime } from '@openatelier/client-core';
import { useKeyboardSettings } from '@openatelier/ui';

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
  runtime: WorkbenchRuntime,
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

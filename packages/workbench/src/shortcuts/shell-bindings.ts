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

/** 外壳的一条快捷键放进某一层：生效的键按覆盖表算，接住时做 `run`。 */
export function shellBinding(
  shortcut: ShellShortcut,
  overrides: ShortcutOverrides,
  run: () => void,
): ShortcutBinding {
  const id = shortcutIdOf(SHELL_SHORTCUT_OWNER, shortcut);
  return { id, keys: effectiveKeys(id, SHELL_SHORTCUTS[shortcut].keys, overrides), run };
}

/** 外壳的一条快捷键生效的第一个键、按当前系统写好的字，按钮提示里用；用户设成「不用」了是 `undefined`。 */
export function useShellShortcutLabel(shortcut: ShellShortcut): string | undefined {
  const { platform, overrides } = useKeyboardSettings();
  const id = shortcutIdOf(SHELL_SHORTCUT_OWNER, shortcut);
  const [firstKey] = effectiveKeys(id, SHELL_SHORTCUTS[shortcut].keys, overrides);
  return firstKey === undefined ? undefined : formatShortcut(firstKey, platform);
}

import {
  effectiveKeys,
  SHELL_SHORTCUT_OWNER,
  SHELL_SHORTCUTS,
  shortcutIdOf,
  type ShellShortcut,
  type ShortcutBinding,
  type ShortcutOverrides,
} from '@openatelier/sdk';

/** 外壳的一条快捷键放进某一层：生效的键按覆盖表算，接住时做 `run`。 */
export function shellBinding(
  shortcut: ShellShortcut,
  overrides: ShortcutOverrides,
  run: () => void,
): ShortcutBinding {
  const id = shortcutIdOf(SHELL_SHORTCUT_OWNER, shortcut);
  return { id, keys: effectiveKeys(id, SHELL_SHORTCUTS[shortcut].keys, overrides), run };
}

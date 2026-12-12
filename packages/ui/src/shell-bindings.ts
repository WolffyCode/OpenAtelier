import {
  effectiveKeys,
  formatShortcut,
  SHELL_SHORTCUT_OWNER,
  shortcutIdOf,
  type ShellCommand,
  type ShortcutBinding,
  type ShortcutOverrides,
  type ShortcutScope,
} from '@openatelier/sdk';
import { useKeyboardSettings } from './shortcuts.tsx';

// 外壳命令的键（需求 0045、0273）：画布、侧边栏、设置、内核的按键分发都照这一份算生效的键，不碰内核的状态

/** 没有快捷键、只拦住外层的弹层：外壳的菜单、确认框，拖动中，页签里组件画的弹层。 */
export const BLOCKING_POPUP: ShortcutScope = { layer: 'popup', isBlocking: true, bindings: [] };

/** 外壳的一条命令放进某一层：生效的键按覆盖表算，接住时做 `run`。 */
export function shellBinding(
  command: ShellCommand,
  overrides: ShortcutOverrides,
  run: () => void,
): ShortcutBinding {
  const id = shortcutIdOf(SHELL_SHORTCUT_OWNER, command.name);
  return { id, keys: effectiveKeys(id, command.keys, overrides), run };
}

/** 一组写着默认键的快捷键（插件登记的全局快捷键，需求 0089）换成生效的键：按覆盖表算。 */
export function withEffectiveKeys(
  bindings: readonly ShortcutBinding[],
  overrides: ShortcutOverrides,
): ShortcutBinding[] {
  return bindings.map((binding) => ({
    id: binding.id,
    keys: effectiveKeys(binding.id, binding.keys, overrides),
    run: () => binding.run(),
  }));
}

/**
 * 取快捷键显示用的字的函数（`⌘T`）：给一次要取好几条的地方用，比如拼菜单的每一项。`owner` 是外壳（{@link SHELL_SHORTCUT_OWNER}）
 * 或组件的 id，`defaultKeys` 是它声明的默认键；生效的键按覆盖表算，用户设成「不用」了是 `undefined`。
 */
export function useCommandKeyLabeler(): (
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

/** 外壳的一条命令生效的第一个键、按当前系统写好的字，按钮提示里用；用户设成「不用」了是 `undefined`。 */
export function useShellShortcutLabel(command: ShellCommand): string | undefined {
  return useCommandKeyLabeler()(SHELL_SHORTCUT_OWNER, command.name, command.keys);
}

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
import { useKeyboardSettings, type ShortcutsApi } from '@openatelier/ui';
import type { KernelRuntime } from '../workbench-context.ts';

/** 外壳的一条命令放进某一层：生效的键按覆盖表算，接住时做 `run`。 */
export function shellBinding(
  command: ShellCommand,
  overrides: ShortcutOverrides,
  run: () => void,
): ShortcutBinding {
  const id = shortcutIdOf(SHELL_SHORTCUT_OWNER, command.name);
  return { id, keys: effectiveKeys(id, command.keys, overrides), run };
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

function doNothing(): void {}

/**
 * 整窗面板盖着画布时，画布的键在最外面截下、不做事（需求 0089、0265）：命令登记表里整窗面板盖着时不做事的那些，连同插件登记的
 * 全局快捷键。没人截的话 Mac 客户端里 ⌘W 会落到默认菜单去关窗口。设置开着、窗口的面板层有人时都放这一层；内核按「盖着」规则
 * 不分发画布的命令以后删掉（需求 0270）。
 */
export function coveredCanvasScope(
  runtime: KernelRuntime,
  shortcuts: Pick<ShortcutsApi, 'registeredCommands'>,
  overrides: ShortcutOverrides,
): ShortcutScope {
  return {
    layer: 'global',
    isBlocking: false,
    bindings: [
      ...shortcuts
        .registeredCommands()
        .filter(({ isCoverable }) => isCoverable)
        .map((command) => shellBinding(command, overrides, doNothing)),
      ...pluginGlobalBindings(runtime, overrides).map((binding) => ({
        ...binding,
        run: doNothing,
      })),
    ],
  };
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

/** 外壳的一条命令生效的第一个键、按当前系统写好的字，按钮提示里用；用户设成「不用」了是 `undefined`。 */
export function useShellShortcutLabel(command: ShellCommand): string | undefined {
  return useShortcutLabeler()(SHELL_SHORTCUT_OWNER, command.name, command.keys);
}

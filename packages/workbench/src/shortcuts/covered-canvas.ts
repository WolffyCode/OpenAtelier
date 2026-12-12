import type { ShortcutOverrides, ShortcutScope } from '@openatelier/sdk';
import { shellBinding, withEffectiveKeys, type ShortcutsApi } from '@openatelier/ui';

function doNothing(): void {}

/**
 * 整窗面板盖着画布时，画布的键在最外面截下、不做事（需求 0089、0265）：命令登记表里整窗面板盖着时不做事的那些，连同插件登记的
 * 全局快捷键。没人截的话 Mac 客户端里 ⌘W 会落到默认菜单去关窗口。设置开着、窗口的面板层有人时都放这一层。是内核临时的做法，
 * 不进共享给插件的 ui：内核按「盖着」规则不分发画布的命令以后删掉（需求 0270）。
 */
export function coveredCanvasScope(
  shortcuts: Pick<ShortcutsApi, 'registeredCommands' | 'globalShortcuts'>,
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
      ...withEffectiveKeys(shortcuts.globalShortcuts(), overrides).map((binding) => ({
        ...binding,
        run: doNothing,
      })),
    ],
  };
}

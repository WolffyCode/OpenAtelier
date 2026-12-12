import type { ShortcutScope } from '@openatelier/sdk';
import {
  isInShortcutPopup,
  shortcutsContract,
  useKeyboardSettings,
  type CollectScopes,
} from '@openatelier/ui';
import { useCallback, useEffect } from 'react';
import { useShellService } from '../shell-service.ts';
import { pluginGlobalBindings, shellBinding } from '../shortcuts/shell-bindings.ts';
import { SETTINGS_COMMANDS } from './settings-commands.ts';
import { BLOCKING_POPUP, usePageScopes } from '../shortcuts/workbench-shortcuts.tsx';
import { CARD_SELECTOR } from './card-navigation.ts';
import { useSettingsRuntime } from './settings-runtime.ts';

const ESCAPE = 'Escape';

function doNothing(): void {}

/**
 * 设置开着时的按键分层（需求 0048），从里到外：焦点所在的卡里组件画的弹层 → 这张卡的组件 → 设置页自己（⌘F 搜索）。
 * 画布的键（命令登记表里整窗面板盖着时不做事的那些，连同插件登记的全局快捷键，需求 0089）在最外面截下、不做事：画布卸掉了，
 * 没人截的话 Mac 客户端里 ⌘W 会落到默认菜单去关窗口。内核按「盖着」规则不分发画布的命令以后，这一层删掉（需求 0270）。
 */
export function useSettingsScopes(focusSearch: () => void): void {
  const runtime = useSettingsRuntime();
  const shortcuts = useShellService(shortcutsContract);
  const { overrides } = useKeyboardSettings();
  const collect = useCallback<CollectScopes>(
    (target, scopeOf) => {
      const card = target?.closest(CARD_SELECTOR) ?? null;
      const contentId = card?.getAttribute('data-content-id') ?? null;
      const content = contentId === null ? undefined : scopeOf(contentId);
      const isInCardPopup = card !== null && isInShortcutPopup(target);
      const settingsPage: ShortcutScope = {
        layer: 'global',
        isBlocking: false,
        bindings: [shellBinding(SETTINGS_COMMANDS.searchSettings, overrides, focusSearch)],
      };
      const hiddenCanvas: ShortcutScope = {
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
      return [
        ...(isInCardPopup ? [BLOCKING_POPUP] : []),
        ...(content === undefined ? [] : [content]),
        settingsPage,
        hiddenCanvas,
      ];
    },
    [runtime, shortcuts, overrides, focusSearch],
  );
  usePageScopes(collect);
}

/**
 * Esc 往外退一步。听在 window 的冒泡阶段：菜单、确认框、插件弹层先拿到，它们开着时走不到这里；卡里面处理过的
 * （`preventDefault` 过）也不退。
 */
export function useEscapeToStepOut(stepOut: () => void): void {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const isUnhandledEscape =
        event.key === ESCAPE && !event.defaultPrevented && !event.isComposing;
      if (isUnhandledEscape) {
        event.preventDefault();
        stepOut();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [stepOut]);
}

import type { ShortcutScope } from '@openatelier/sdk';
import { isInShortcutPopup, useKeyboardSettings, type CollectScopes } from '@openatelier/ui';
import { useCallback, useEffect } from 'react';
import { CANVAS_SHORTCUTS } from '../canvas/canvas-shortcuts.tsx';
import { pluginGlobalBindings, shellBinding } from '../shortcuts/shell-bindings.ts';
import { BLOCKING_POPUP, usePageScopes } from '../shortcuts/workbench-shortcuts.tsx';
import { useWorkbench } from '../workbench-context.ts';
import { CARD_SELECTOR } from './card-navigation.ts';

const ESCAPE = 'Escape';

function doNothing(): void {}

/**
 * 设置开着时的按键分层（需求 0048），从里到外：焦点所在的卡里组件画的弹层 → 这张卡的组件 → 设置页自己（⌘F 搜索）。
 * 画布的键（连同插件登记的全局快捷键，需求 0089）在最外面截下、不做事：画布卸掉了，没人截的话 Mac 客户端里 ⌘W 会落到
 * 默认菜单去关窗口。
 */
export function useSettingsScopes(focusSearch: () => void): void {
  const { runtime } = useWorkbench();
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
        bindings: [shellBinding('searchSettings', overrides, focusSearch)],
      };
      const hiddenCanvas: ShortcutScope = {
        layer: 'global',
        isBlocking: false,
        bindings: [
          ...CANVAS_SHORTCUTS.map((name) => shellBinding(name, overrides, doNothing)),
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
    [runtime, overrides, focusSearch],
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

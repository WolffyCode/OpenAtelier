import type { ShortcutScope } from '@openatelier/sdk';
import {
  BLOCKING_POPUP,
  isInShortcutPopup,
  shellBinding,
  useKeyboardSettings,
  type CollectScopes,
} from '@openatelier/ui';
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { SETTINGS_COMMANDS } from './settings-commands.ts';
import { useSettingsRuntime } from './settings-runtime.ts';

const ESCAPE = 'Escape';
const CONTENT_SELECTOR = '[data-content-id]';
// 鼠标的「后退」侧键（MouseEvent.button）
const BACK_BUTTON = 3;
// 双指往右滑（需求 0270）：手指走 1、这一层走 0.4；攒够 110 像素松手就回上一层；停 120 毫秒算松手，弹回去 220 毫秒
const SWIPE_FOLLOW = 0.4;
const SWIPE_THRESHOLD_PX = 110;
const SWIPE_END_MS = 120;
const SWIPE_RETURN_MS = 220;

/** 设置自己的两条键：⌘F 搜索、⌘[ 回上一层。 */
export interface SettingsKeyActions {
  readonly focusSearch: () => void;
  readonly back: () => void;
}

/**
 * 设置开着时的按键分层（需求 0048），从里到外：焦点所在内容里组件画的弹层 → 这份内容的组件 → 设置自己（⌘F 搜索、⌘[ 回上一层）。
 * 画布的键在最外面截下、不做事那一层由内核的按键分发自己加（需求 0283）。这两条命令只在设置挂着时登记进内核的命令表（需求 0269）。
 */
export function useSettingsScopes(actions: SettingsKeyActions): void {
  const { shortcuts } = useSettingsRuntime().facades;
  const { overrides } = useKeyboardSettings();
  const { focusSearch, back } = actions;
  const collect = useCallback<CollectScopes>(
    (target, scopeOf) => {
      const holder = target?.closest(CONTENT_SELECTOR) ?? null;
      const contentId = holder?.getAttribute('data-content-id') ?? null;
      const content = contentId === null ? undefined : scopeOf(contentId);
      const isInContentPopup = holder !== null && isInShortcutPopup(target);
      const settings: ShortcutScope = {
        layer: 'global',
        isBlocking: false,
        bindings: [
          shellBinding(SETTINGS_COMMANDS.searchSettings, overrides, focusSearch),
          shellBinding(SETTINGS_COMMANDS.settingsBack, overrides, back),
        ],
      };
      return [
        ...(isInContentPopup ? [BLOCKING_POPUP] : []),
        ...(content === undefined ? [] : [content]),
        settings,
      ];
    },
    [overrides, focusSearch, back],
  );
  useEffect(() => shortcuts.registerCommands(Object.values(SETTINGS_COMMANDS)), [shortcuts]);
  useEffect(() => shortcuts.setPageScopes(collect), [shortcuts, collect]);
}

/**
 * Esc 往外退一步。听在 window 的冒泡阶段：菜单、确认框、插件弹层先拿到，它们开着时走不到这里；内容里处理过的
 * （`preventDefault` 过）也不退；输入法正在组字时归输入法。按住不连退（设置稿第 3.4 节，需求 0299）：键盘连发的那几下吞掉，
 * 不然一路退到把设置关上。
 */
export function useEscapeToStepOut(stepOut: () => void): void {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const isUnhandledEscape =
        event.key === ESCAPE && !event.defaultPrevented && !event.isComposing;
      if (!isUnhandledEscape) {
        return;
      }
      event.preventDefault();
      if (!event.repeat) {
        stepOut();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [stepOut]);
}

/** 鼠标「后退」侧键回上一层（需求 0270）；挡掉浏览器自己的后退。 */
export function useMouseBack(panelRef: RefObject<HTMLElement | null>, back: () => void): void {
  useEffect(() => {
    const panel = panelRef.current;
    if (panel === null) {
      return undefined;
    }
    const swallow = (event: MouseEvent): void => {
      if (event.button === BACK_BUTTON) {
        event.preventDefault();
      }
    };
    const handleUp = (event: MouseEvent): void => {
      if (event.button === BACK_BUTTON) {
        event.preventDefault();
        back();
      }
    };
    panel.addEventListener('mousedown', swallow);
    panel.addEventListener('mouseup', handleUp);
    return () => {
      panel.removeEventListener('mousedown', swallow);
      panel.removeEventListener('mouseup', handleUp);
    };
  }, [panelRef, back]);
}

// 指针下面有还能往左滚的东西：这一下归它
function canScrollLeftUnder(target: EventTarget | null, area: HTMLElement): boolean {
  let element = target instanceof HTMLElement ? target : null;
  while (element !== null && element !== area) {
    if (element.scrollLeft > 0) {
      return true;
    }
    element = element.parentElement;
  }
  return false;
}

/**
 * 触控板双指往右滑回上一层（需求 0270）：滑的时候这一层跟着手往右挪，攒够了松手就回、不够就弹回去；指针下面有还能往左滚的东西
 * 时让给它。`isEnabled` 为假（总览页）时不跟手。
 */
export function useSwipeBack(
  areaRef: RefObject<HTMLElement | null>,
  options: { readonly isEnabled: boolean; readonly back: () => void },
): void {
  const { isEnabled, back } = options;
  const travel = useRef(0);
  useEffect(() => {
    const area = areaRef.current;
    if (area === null || !isEnabled) {
      return undefined;
    }
    let endTimer: number | undefined;
    const shown = (): HTMLElement | null =>
      area.querySelector<HTMLElement>('[data-settings-layer][data-hidden="false"]');
    const finish = (): void => {
      const layer = shown();
      const isFarEnough = travel.current >= SWIPE_THRESHOLD_PX;
      travel.current = 0;
      layer?.style.removeProperty('transform');
      if (isFarEnough) {
        back();
      } else {
        layer?.animate([{ transform: 'translateX(8px)' }, { transform: 'none' }], SWIPE_RETURN_MS);
      }
    };
    const handleWheel = (event: WheelEvent): void => {
      const isHorizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (!isHorizontal || canScrollLeftUnder(event.target, area)) {
        return;
      }
      travel.current = Math.max(0, travel.current - event.deltaX);
      const layer = shown();
      layer?.style.setProperty(
        'transform',
        `translateX(${String(travel.current * SWIPE_FOLLOW)}px)`,
      );
      layer?.setAttribute('data-swipe-ready', String(travel.current >= SWIPE_THRESHOLD_PX));
      window.clearTimeout(endTimer);
      endTimer = window.setTimeout(finish, SWIPE_END_MS);
    };
    area.addEventListener('wheel', handleWheel, { passive: true });
    return () => {
      area.removeEventListener('wheel', handleWheel);
      window.clearTimeout(endTimer);
    };
  }, [areaRef, isEnabled, back]);
}

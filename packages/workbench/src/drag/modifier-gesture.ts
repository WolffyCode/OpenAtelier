import type { KeyboardPlatform } from '@openatelier/sdk';
import { useKeyboardSettings } from '@openatelier/ui';
import { useEffect, type RefObject } from 'react';

// 画布手势的主修饰键（需求 0217，设计第 11.2、11.3 节）：Mac 上是 ⌘，Windows、Linux 上是 Ctrl。按着它拖空白处、拖卡身
// 都是平移画布，按着它滚滚轮是缩放；拖标题栏时按着它是不吸对齐参考线。⌃ 交还系统（Mac 上 ⌃ 点就是右键），外壳不截。

/** 指针、滚轮事件上按没按着主修饰键。 */
export function isPrimaryModifierHeld(
  event: Pick<MouseEvent, 'metaKey' | 'ctrlKey'>,
  platform: KeyboardPlatform,
): boolean {
  return platform === 'mac' ? event.metaKey : event.ctrlKey;
}

/** 主修饰键的键名（`KeyboardEvent.key`）。 */
export function primaryModifierKeyOf(platform: KeyboardPlatform): string {
  return platform === 'mac' ? 'Meta' : 'Control';
}

/**
 * 按住主修饰键时在画布区上标 `data-modifier-held`：卡上的指针变成小手，提示按着拖哪都是平移（设计第 11.6 节第 3 条）。
 * 窗口失焦时清掉，免得松开的那一下没收到、一直是小手。
 */
export function useModifierHeldMarker(areaRef: RefObject<HTMLElement | null>): void {
  const { platform } = useKeyboardSettings();
  useEffect(() => {
    const modifierKey = primaryModifierKeyOf(platform);
    const mark = (isHeld: boolean): void => {
      const area = areaRef.current;
      if (area === null) {
        return;
      }
      if (isHeld) {
        area.dataset.modifierHeld = 'true';
      } else {
        Reflect.deleteProperty(area.dataset, 'modifierHeld');
      }
    };
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === modifierKey) {
        mark(event.type === 'keydown');
      }
    };
    const clear = (): void => mark(false);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', handleKey);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', handleKey);
      window.removeEventListener('blur', clear);
    };
  }, [areaRef, platform]);
}

import { FONT_SIZE_LIMITS } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { createMemoryConfig } from '../memory-config.ts';
import { createTestAppearance } from '../test-appearance.ts';
import { pasteTestAppearance } from './test-appearance-style.ts';

const TEST_STYLES = 'style[data-openatelier-test-appearance]';

function rootToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** 外观运行时在界面字号是 `uiFontSize` 时给的小号字和行高。 */
function runtimeSizesAt(uiFontSize: number) {
  const config = createMemoryConfig();
  config.write('appearance', { uiFontSize });
  const { text, rows } = createTestAppearance({ config }).appearance.current();
  return { textSm: `${String(text.sm)}px`, row: `${String(rows.regular)}px` };
}

describe('pasteTestAppearance：按界面字号贴外观（需求 0164）', () => {
  test('贴上的字号令牌跟外观运行时在那个界面字号下算的一样；换回以后是默认的', () => {
    const before = { textSm: rootToken('--oa-text-sm'), row: rootToken('--oa-row') };
    expect(before).toEqual(runtimeSizesAt(FONT_SIZE_LIMITS.ui.fallback));

    const restore = pasteTestAppearance({ uiFontSize: FONT_SIZE_LIMITS.ui.max });
    const pasted = { textSm: rootToken('--oa-text-sm'), row: rootToken('--oa-row') };
    restore();

    expect(pasted).toEqual(runtimeSizesAt(FONT_SIZE_LIMITS.ui.max));
    expect(pasted).not.toEqual(before);
    expect({ textSm: rootToken('--oa-text-sm'), row: rootToken('--oa-row') }).toEqual(before);
  });

  test('贴几次都只有一个测试外观的 <style>，不越贴越多', () => {
    const restoreSmallest = pasteTestAppearance({ uiFontSize: FONT_SIZE_LIMITS.ui.min });
    const restoreLargest = pasteTestAppearance({ uiFontSize: FONT_SIZE_LIMITS.ui.max });
    const count = document.querySelectorAll(TEST_STYLES).length;
    restoreLargest();
    restoreSmallest();

    expect(count).toBe(1);
    expect(rootToken('--oa-text-sm')).toBe(runtimeSizesAt(FONT_SIZE_LIMITS.ui.fallback).textSm);
  });
});

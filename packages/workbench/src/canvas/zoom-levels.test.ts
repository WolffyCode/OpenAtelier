import { describe, expect, test } from 'vitest';
import { nextZoomStep, zoomTierOf } from './zoom-levels.ts';

describe('缩放的三档（需求 0189）', () => {
  test('≥ 60% 照常，30%～60% 缩略，< 30% 摘要', () => {
    expect(zoomTierOf(1, 'full')).toBe('full');
    expect(zoomTierOf(0.6, 'full')).toBe('full');
    expect(zoomTierOf(0.59, 'full')).toBe('glance');
    expect(zoomTierOf(0.3, 'glance')).toBe('glance');
    expect(zoomTierOf(0.29, 'glance')).toBe('summary');
    expect(zoomTierOf(0.1, 'full')).toBe('summary');
  });

  test('往回换档要多过 3% 才换：停在边上不来回闪', () => {
    expect(zoomTierOf(0.61, 'glance')).toBe('glance');
    expect(zoomTierOf(0.62, 'glance')).toBe('glance');
    expect(zoomTierOf(0.63, 'glance')).toBe('full');
    expect(zoomTierOf(0.31, 'summary')).toBe('summary');
    expect(zoomTierOf(0.33, 'summary')).toBe('glance');
    // 从摘要一下放大到 100%：直接回照常
    expect(zoomTierOf(1, 'summary')).toBe('full');
  });

  test('0.6 乘除过几次的浮点误差算在 60% 上', () => {
    const almostReadable = (0.6 * 3) / 3 - 1e-9;
    expect(zoomTierOf(almostReadable, 'full')).toBe('full');
  });
});

describe('⌘= ⌘- 按档跳（需求 0189）', () => {
  test('在一档上：跳到相邻的那一档', () => {
    expect(nextZoomStep(1, 1)).toBe(1.25);
    expect(nextZoomStep(1, -1)).toBe(0.75);
    expect(nextZoomStep(0.25, -1)).toBe(0.1);
  });

  test('停在两档之间：往哪边按就跳到那边最近的一档', () => {
    expect(nextZoomStep(0.6, 1)).toBe(0.75);
    expect(nextZoomStep(0.6, -1)).toBe(0.5);
  });

  test('到头了停在 10% 和 200%', () => {
    expect(nextZoomStep(2, 1)).toBe(2);
    expect(nextZoomStep(0.1, -1)).toBe(0.1);
  });
});

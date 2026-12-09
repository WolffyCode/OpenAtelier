import { describe, expect, test } from 'vitest';
import { maximizeKeyframes } from './maximize-motion.ts';

const FRAMES = {
  rect: { x: 100, y: 50, w: 400, h: 300 },
  camera: { x: 20, y: 10, zoom: 0.5 },
  area: { width: 1000, height: 600 },
};

describe('放大、还原的过渡', () => {
  test('放大：从卡自己那一块缩放到铺满画布区，只动 transform', () => {
    expect(maximizeKeyframes(true, FRAMES)).toEqual([
      { transform: 'translate(100px, 50px) scale(0.4, 0.5)' },
      { transform: 'translate(20px, 10px) scale(2)' },
    ]);
  });

  test('还原：从铺满画布区缩回卡自己那一块', () => {
    expect(maximizeKeyframes(false, FRAMES)).toEqual([
      { transform: 'translate(20px, 10px) scale(5, 4)' },
      { transform: 'translate(100px, 50px)' },
    ]);
  });
});

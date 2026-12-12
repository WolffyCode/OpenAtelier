import { describe, expect, test } from 'vitest';
import { NO_INSETS } from '../overlay/overlay-store.ts';
import { maximizedBoxOf, maximizeKeyframes } from './maximize-motion.ts';

const FRAMES = {
  rect: { x: 100, y: 50, w: 400, h: 300 },
  camera: { x: 20, y: 10, zoom: 0.5 },
  box: { left: 0, top: 0, width: 1000, height: 600 },
};
// 浮岛贴在下边时让开下面 56（需求 0195）：铺满的那一块从画布区左上角起，高少 56
const BOTTOM_ISLAND_BOX = { left: 0, top: 0, width: 1000, height: 544 };
// 浮岛竖着贴在左边时让开左边 58：那一块的左上角往右挪 58，按镜头缩放换成世界坐标是 116
const LEFT_ISLAND_BOX = { left: 58, top: 0, width: 942, height: 600 };

describe('放大、还原的过渡', () => {
  test('放大：从卡自己那一块缩放到铺满画布区，只动 transform', () => {
    expect(maximizeKeyframes(true, FRAMES)).toEqual([
      { transform: 'translate(100px, 50px) scale(0.4, 0.5)' },
      { transform: 'translate(20px, 10px) scale(2)' },
    ]);
  });

  test('浮岛在下边：放大的卡只铺到浮岛那一条上面，变的只有高', () => {
    expect(maximizeKeyframes(true, { ...FRAMES, box: BOTTOM_ISLAND_BOX })).toEqual([
      { transform: 'translate(100px, 50px) scale(0.4, 0.5514705882352942)' },
      { transform: 'translate(20px, 10px) scale(2)' },
    ]);
  });

  test('浮岛竖着贴在左边：放大的卡从浮岛那一条右边铺起，还原时从那里缩回来', () => {
    const frames = { ...FRAMES, box: LEFT_ISLAND_BOX };
    expect(maximizeKeyframes(true, frames).at(-1)).toEqual({
      transform: 'translate(136px, 10px) scale(2)',
    });
    expect(maximizeKeyframes(false, frames).at(0)).toEqual({
      transform: 'translate(136px, 10px) scale(4.71, 4)',
    });
  });

  test('还原：从铺满画布区缩回卡自己那一块', () => {
    expect(maximizeKeyframes(false, FRAMES)).toEqual([
      { transform: 'translate(20px, 10px) scale(5, 4)' },
      { transform: 'translate(100px, 50px)' },
    ]);
  });
});

describe('放大的卡铺在哪（需求 0195）', () => {
  const AREA = { width: 1000, height: 600 };
  // 浮岛横着贴边让开 56、竖着贴边让开 58（island-geometry.ts 的 islandBandInsets）
  const HORIZONTAL_BAND = 56;
  const VERTICAL_BAND = 58;

  test('让开下边、上边、左边、右边那一条：铺满的那一块少掉那一条', () => {
    expect(maximizedBoxOf(AREA, { ...NO_INSETS, bottom: HORIZONTAL_BAND })).toEqual(
      BOTTOM_ISLAND_BOX,
    );
    expect(maximizedBoxOf(AREA, { ...NO_INSETS, top: HORIZONTAL_BAND })).toEqual({
      left: 0,
      top: 56,
      width: 1000,
      height: 544,
    });
    expect(maximizedBoxOf(AREA, { ...NO_INSETS, left: VERTICAL_BAND })).toEqual(LEFT_ISLAND_BOX);
    expect(maximizedBoxOf(AREA, { ...NO_INSETS, right: VERTICAL_BAND })).toEqual({
      left: 0,
      top: 0,
      width: 942,
      height: 600,
    });
  });
});

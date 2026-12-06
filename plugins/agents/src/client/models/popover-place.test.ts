import { expect, test } from 'vitest';
import { popoverPlaceOf } from './popover-place.ts';

const VIEWPORT = { width: 1000, height: 800 };
const POPOVER = { width: 300, height: 200 };

test('摆在按钮正上方，左边对齐', () => {
  const place = popoverPlaceOf({ left: 100, top: 500, bottom: 528 }, POPOVER, VIEWPORT);
  expect(place).toEqual({ left: 100, top: 292 });
});

test('右边放不下就往左挪，不出窗口；比窗口还宽时从左边开始', () => {
  const anchor = { left: 900, top: 500, bottom: 528 };
  expect(popoverPlaceOf(anchor, POPOVER, VIEWPORT).left).toBe(692);
  expect(popoverPlaceOf(anchor, { width: 1200, height: 200 }, VIEWPORT).left).toBe(8);
});

test('上面放不下：下面更宽敞就放到下面，不然贴着窗口上沿', () => {
  expect(popoverPlaceOf({ left: 100, top: 150, bottom: 178 }, POPOVER, VIEWPORT).top).toBe(186);
  const tall = { width: 300, height: 700 };
  expect(popoverPlaceOf({ left: 100, top: 600, bottom: 628 }, tall, VIEWPORT).top).toBe(8);
});

import { describe, expect, test } from 'vitest';
import { layoutColumns, scrollLeftToShow } from './settings-geometry.ts';

const VIEW_WIDTH = 1000;

describe('设置里一排卡的位置（需求 0048）', () => {
  test('从第一张卡右边开始排，隔 12；整排的宽含最右边的间距', () => {
    expect(layoutColumns(['list', 'form'], 0)).toEqual({
      boxes: [
        { left: 236, width: 196 },
        { left: 444, width: 520 },
      ],
      contentWidth: 976,
    });
    expect(layoutColumns([], 0)).toEqual({ boxes: [], contentWidth: 236 });
  });

  test('最右边那列撑到窗口右边，留出 12；前面的照档位（需求 0081）', () => {
    expect(layoutColumns(['list', 'form'], 1600)).toEqual({
      boxes: [
        { left: 236, width: 196 },
        { left: 444, width: 1144 },
      ],
      contentWidth: 1600,
    });
  });

  test('一排放不下时最右边那列照档位，整排横着滚（需求 0081）', () => {
    expect(layoutColumns(['list', 'form'], 900)).toEqual({
      boxes: [
        { left: 236, width: 196 },
        { left: 444, width: 520 },
      ],
      contentWidth: 976,
    });
  });

  test('已经整个露着就不滚', () => {
    const view = { scrollLeft: 0, width: VIEW_WIDTH };
    expect(scrollLeftToShow({ left: 444, width: 520 }, view)).toBeNull();
  });

  test('右边没露全：滚到它的右边留出 12', () => {
    const view = { scrollLeft: 0, width: VIEW_WIDTH };
    expect(scrollLeftToShow({ left: 976, width: 380 }, view)).toBe(368);
  });

  test('被第一张卡盖住了：滚到它紧挨着第一张卡', () => {
    const view = { scrollLeft: 500, width: VIEW_WIDTH };
    expect(scrollLeftToShow({ left: 444, width: 520 }, view)).toBe(208);
  });

  test('比能露的地方还宽：对齐左边，从头看起', () => {
    const view = { scrollLeft: 0, width: 800 };
    expect(scrollLeftToShow({ left: 444, width: 780 }, view)).toBe(208);
  });
});

import { describe, expect, test } from 'vitest';
import { PANEL_WIDTH, placePanel, type WindowBox } from './panel-placement.ts';

const WINDOW = { windowWidth: 1280, windowHeight: 760 };
const PANEL = { width: PANEL_WIDTH, height: 300 };
const MARGIN = 8;

function buttonAt(left: number, top: number): WindowBox {
  return { left, top, right: left + 26, bottom: top + 26 };
}

function isInsideWindow(placement: ReturnType<typeof placePanel>, height: number): boolean {
  const bottom = placement.top + Math.min(height, placement.maxHeight);
  return (
    placement.left >= MARGIN &&
    placement.left + placement.width <= WINDOW.windowWidth - MARGIN &&
    placement.top >= MARGIN &&
    bottom <= WINDOW.windowHeight - MARGIN
  );
}

describe('联动面板往哪弹', () => {
  test('「联动」按钮在卡的右头：先往左下展开，右边对齐按钮', () => {
    const anchor = buttonAt(700, 60);
    const placement = placePanel(anchor, PANEL, { ...WINDOW, kind: 'button' });
    expect(placement).toMatchObject({ vertical: 'below', horizontal: 'end' });
    expect(placement.left + placement.width).toBe(anchor.right);
    expect(placement.top).toBeGreaterThan(anchor.bottom);
  });

  test('卡在画布最左：按钮往左放不下，换成往右下展开', () => {
    const placement = placePanel(buttonAt(240, 60), PANEL, { ...WINDOW, kind: 'button' });
    expect(placement.horizontal).toBe('start');
    expect(isInsideWindow(placement, PANEL.height)).toBe(true);
  });

  test('页签先往右下展开；靠窗口右边放不下就往左', () => {
    const tab = { left: 300, top: 60, right: 420, bottom: 88 };
    expect(placePanel(tab, PANEL, { ...WINDOW, kind: 'tab' }).horizontal).toBe('start');
    const rightTab = { left: 1100, top: 60, right: 1220, bottom: 88 };
    expect(placePanel(rightTab, PANEL, { ...WINDOW, kind: 'tab' }).horizontal).toBe('end');
  });

  test('卡在最下面：下面放不下就往上弹，尖角朝下', () => {
    const placement = placePanel(buttonAt(700, 600), PANEL, { ...WINDOW, kind: 'button' });
    expect(placement.vertical).toBe('above');
    expect(placement.top + PANEL.height).toBeLessThan(600);
    expect(isInsideWindow(placement, PANEL.height)).toBe(true);
  });

  test('上下都放不下：放空间大的那边，面板限高、里面滚，不出窗口', () => {
    const tall = { width: PANEL_WIDTH, height: 900 };
    const placement = placePanel(buttonAt(700, 200), tall, { ...WINDOW, kind: 'button' });
    expect(placement.vertical).toBe('below');
    expect(placement.maxHeight).toBeLessThan(tall.height);
    expect(isInsideWindow(placement, tall.height)).toBe(true);
  });

  test('窗口比面板还窄：面板缩到窗口宽减边距，贴着窗口边', () => {
    const narrow = { windowWidth: 300, windowHeight: 760 };
    const placement = placePanel(buttonAt(150, 60), PANEL, { ...narrow, kind: 'button' });
    expect(placement.width).toBe(narrow.windowWidth - MARGIN * 2);
    expect(placement.left).toBe(MARGIN);
    expect(placement.horizontal).toBe('clamped');
  });

  test('尖角对着锚点中间；锚点偏到面板外时尖角停在离面板边 16 像素', () => {
    const tab = { left: 300, top: 60, right: 420, bottom: 88 };
    const placement = placePanel(tab, PANEL, { ...WINDOW, kind: 'tab' });
    expect(placement.left + placement.beakX).toBe((tab.left + tab.right) / 2);
    const edge = placePanel(buttonAt(1260, 60), PANEL, { ...WINDOW, kind: 'button' });
    expect(edge.beakX).toBe(edge.width - 16);
  });
});

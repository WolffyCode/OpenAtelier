// 浮岛的界面状态往内核的避让区登记（需求 0263、0264）：建好先登记一次，换边跟着变，收起时关菜单、藏起、不让那一条
import { NO_INSETS } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { createAvoidArea } from '../overlay/avoid-area.ts';
import { createOverlayStore, overlaysApiOf } from '../overlay/overlay-store.ts';
import { createIslandStore } from './island-store.ts';

const MENU = { anchor: { x: 0, y: 0 }, label: '菜单', entries: [] };

function setUp() {
  const overlays = createOverlayStore();
  const avoid = createAvoidArea();
  const island = createIslandStore(
    { avoid, overlays: overlaysApiOf(overlays) },
    { placement: { edge: 'left', ratio: 0.5 } },
  );
  return { overlays, island, bar: () => avoid.current() };
}

describe('浮岛往内核登记', () => {
  test('建好就登记一次：贴哪条边、没藏起来、让开那一条', () => {
    const { bar } = setUp();
    expect(bar()).toMatchObject({ edge: 'left', isHidden: false });
    expect(bar().insets.left).toBeGreaterThan(0);
    expect(bar().insets.top).toBe(0);
  });

  test('换边跟着变；同一条边上挪动，登记的让开那一条还是同一个对象', () => {
    const { island, bar } = setUp();
    island.getState().place({ edge: 'top', ratio: 0.2 });
    const insets = bar().insets;
    expect(bar().edge).toBe('top');
    expect(insets).toMatchObject({ top: expect.any(Number), left: 0 });
    island.getState().place({ edge: 'top', ratio: 0.8 });
    expect(bar().insets).toBe(insets);
  });

  test('收成圆点：开着的菜单关掉，藏起来，不再让那一条；展开回来照旧', () => {
    const { overlays, island, bar } = setUp();
    overlays.getState().openMenu(MENU);
    island.getState().toggleCollapsed();
    expect(overlays.getState().menu).toBeNull();
    expect(bar()).toMatchObject({ isHidden: true, insets: NO_INSETS });
    island.getState().toggleCollapsed();
    expect(bar().isHidden).toBe(false);
    expect(bar().insets.left).toBeGreaterThan(0);
  });
});

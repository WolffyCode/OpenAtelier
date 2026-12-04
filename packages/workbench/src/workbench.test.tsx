import '@openatelier/ui/theme.css';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CARD_GAP, GRID_PAD } from './canvas/grid-geometry.ts';
import railStyles from './rail/rail.module.css';
import { firstCanvasOf } from './rail/first-canvas.ts';
import { CANVAS_ICONS } from './rail/canvas-icons.ts';
import {
  activeCanvasIdOf,
  cardElement,
  FRAME,
  placeCard,
  renderWorkbench,
  TEST_GRID,
} from './testing.tsx';

const BOTH_SIDES = 2;
const HALF = 2;
// One Dark Pro Flat 的外框 #21252b 和卡片 #282c34；画布区比外框深一档 #1b1e23，内边线 #2a2e36
const FRAME_RGB = 'rgb(33, 37, 43)';
const ISLAND_RGB = 'rgb(40, 44, 52)';
const CANVAS_RGB = 'rgb(27, 30, 35)';
const CANVAS_EDGE_RGB = 'rgb(42, 46, 54)';
const CARD_BORDER_RGB = 'rgb(47, 51, 59)';
const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const CANVAS_RADIUS = '10px';
const MANY_CANVASES = 30;
const RAIL_BUTTON_PX = 36;
const RAIL_ICON_PX = 20;
const IDLE_CANVAS_ICON_RGB = 'rgb(180, 184, 192)';
const ACTIVE_CANVAS_ICON_RGB = 'rgb(250, 250, 250)';
// 红灯、窄条图标、状态栏图标、顶栏小方块的圆心都在这条竖线上
const ICON_AXIS_X = 24;
// 图标画在 24 的画布上，线宽按屏幕像素算：20 像素及以上 1.5，其余 1.25
const ICON_VIEWBOX = 24;
const LARGE_STROKE_PX = 1.5;
const STROKE_PX = 1.25;
const TITLE_MAX_PX = 280;
const FULL_HEIGHT_CARD = { col: 0, row: 0, w: 8, h: 16 };

function canvasArea(): Element {
  return page.getByRole('region', { name: '画布' }).element();
}

function frameOf(container: HTMLElement): HTMLElement {
  const frame = container.firstElementChild;
  if (!(frame instanceof HTMLElement)) {
    throw new Error('没找到窗口外框');
  }
  return frame;
}

function settingsOf(rail: Element): Element {
  const settings = rail.querySelector(`.${railStyles.settings ?? ''}`);
  if (settings === null) {
    throw new Error('窄条里没有设置');
  }
  return settings;
}

function centerX(element: Element | null | undefined): number | undefined {
  const box = element?.getBoundingClientRect();
  return box === undefined ? undefined : box.left + box.width / HALF;
}

/** 图标在屏幕上画出来的线有多粗：属性里的线宽是 24 画布上的，按图标实际大小换算。 */
function renderedStrokeOf(icon: Element): number {
  const width = icon.getBoundingClientRect().width;
  return (Number.parseFloat(getComputedStyle(icon).strokeWidth) * width) / ICON_VIEWBOX;
}

describe('整个工作台', () => {
  test('首次打开：左边窄条只有「画布 1」，中间是空画布和提示；画布区嵌在顶栏、窄条、状态栏中间', async () => {
    const { runtime } = await renderWorkbench();
    await expect.element(page.getByRole('navigation', { name: '画布列表' })).toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: '画布 1' }))
      .toHaveAttribute('aria-current', 'true');
    await expect
      .element(page.getByRole('region', { name: '画布' }))
      .toMatchTextContent('画布上还没有卡片：在空白处点右键新增');
    expect(runtime.canvasList.getState().canvases).toHaveLength(1);
    const railBox = page.getByRole('navigation').element().getBoundingClientRect();
    const areaBox = canvasArea().getBoundingClientRect();
    expect(railBox.width).toBe(FRAME.railWidth);
    expect(areaBox).toMatchObject({
      left: FRAME.railWidth,
      top: FRAME.titlebarHeight,
      right: window.innerWidth - FRAME.rightGap,
      bottom: window.innerHeight - FRAME.statusHeight,
    });
  });

  test('画布区比外框深一档，圆角 10，一圈淡淡的内边线压在所有层上面', async () => {
    await renderWorkbench();
    const area = canvasArea();
    const areaStyle = getComputedStyle(area);
    expect(areaStyle.backgroundColor).toBe(CANVAS_RGB);
    expect(areaStyle.borderTopLeftRadius).toBe(CANVAS_RADIUS);
    expect(areaStyle.overflow).toBe('hidden');
    const edge = getComputedStyle(area, '::after');
    expect(edge.boxShadow).toContain(CANVAS_EDGE_RGB);
    expect(edge.pointerEvents).toBe('none');
    const highestLayer = Math.max(
      ...[...area.children].map((layer) => Number(getComputedStyle(layer).zIndex) || 0),
    );
    expect(Number(edge.zIndex)).toBeGreaterThan(highestLayer);
  });

  test('窄条直接画在外框上：没有底色、边框和圆角；第一个按钮跟第一张卡顶边对齐，设置跟最下面那张卡底边对齐', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, FULL_HEIGHT_CARD);
    const rail = page.getByRole('navigation').element();
    const railStyle = getComputedStyle(rail);
    expect(railStyle.backgroundColor).toBe(TRANSPARENT);
    expect(railStyle.borderTopWidth).toBe('0px');
    expect(railStyle.borderTopLeftRadius).toBe('0px');
    const cardBox = cardElement(cardId).getBoundingClientRect();
    const firstButton = page.getByRole('button', { name: '画布 1' }).element();
    expect(firstButton.getBoundingClientRect().top).toBe(cardBox.top);
    expect(settingsOf(rail).getBoundingClientRect().bottom).toBe(cardBox.bottom);
    expect(cardBox.top - canvasArea().getBoundingClientRect().top).toBe(CARD_GAP);
  });

  test('卡片的底色是 One Dark Pro Flat 的 #282c34，比外框 #21252b 亮；边框 #2f333b 在深色画布区上看得清', async () => {
    const { runtime, container } = await renderWorkbench();
    const cardId = await placeCard(runtime, { col: 0, row: 0, w: 8, h: 8 });
    const cardInner = cardElement(cardId).firstElementChild;
    if (!(cardInner instanceof HTMLElement)) {
      throw new Error('卡片没有内层');
    }
    expect(getComputedStyle(cardInner).backgroundColor).toBe(ISLAND_RGB);
    expect(getComputedStyle(cardInner).borderTopColor).toBe(CARD_BORDER_RGB);
    expect(getComputedStyle(frameOf(container)).backgroundColor).toBe(FRAME_RGB);
  });

  test('窄条没有卡片标题栏上那些按钮，也不能拖动、缩放、关闭', async () => {
    await renderWorkbench();
    const rail = page.getByRole('navigation').element();
    expect(rail.querySelectorAll('[data-card-header]')).toHaveLength(0);
    expect(rail.querySelectorAll('[data-edge]')).toHaveLength(0);
    expect(rail.closest('[data-card-id]')).toBeNull();
    for (const label of ['固定', '悬浮', '放大', '关闭这张卡', '新增页签']) {
      expect(page.getByRole('navigation').getByRole('button', { name: label }).elements()).toEqual(
        [],
      );
    }
  });

  test('窗口外框左上角叠一片 600×300 的蓝色径向渐变', async () => {
    const { container } = await renderWorkbench();
    const frameStyle = getComputedStyle(frameOf(container));
    expect(frameStyle.backgroundImage).toMatch(/^radial-gradient\(600px 300px at 0px 0px, /);
  });

  test('窄条的按钮 36 像素见方；画布图标和设置图标都是 20 像素；画布图标平时是 #b4b8c0，当前画布是白的', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    const idleCanvas = page.getByRole('button', { name: '画布 1' });
    const activeCanvas = page.getByRole('button', { name: '第二张' });
    await expect.element(activeCanvas).toHaveAttribute('aria-current', 'true');
    // 悬停的画布图标也是白的。前面跑过的测试可能把鼠标留在窄条上，新画出来的按钮落在鼠标底下时，
    // 浏览器要过一会儿才补算悬停，早量晚量结果不一样：先把鼠标挪到画布上，定下没有悬停，再等颜色
    await userEvent.hover(page.getByRole('region', { name: '画布' }));
    const settings = settingsOf(page.getByRole('navigation').element());
    for (const holder of [idleCanvas.element(), activeCanvas.element(), settings]) {
      expect(holder.getBoundingClientRect().width).toBe(RAIL_BUTTON_PX);
      const icon = holder.querySelector('svg');
      if (icon === null) {
        throw new Error('窄条里有个位置没画图标');
      }
      expect(icon.getBoundingClientRect().width).toBe(RAIL_ICON_PX);
    }
    await expect.element(idleCanvas).toHaveStyle({ color: IDLE_CANVAS_ICON_RGB });
    await expect.element(activeCanvas).toHaveStyle({ color: ACTIVE_CANVAS_ICON_RGB });
  });

  test('图标的线宽按屏幕像素算：窄条的 20 像素图标 1.5，卡片和状态栏的小图标 1.25', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, { col: 0, row: 0, w: 8, h: 8 });
    await userEvent.click(page.getByRole('group', { name: '这张卡' }).getByRole('textbox'));
    const railIcon = page.getByRole('button', { name: '画布 1' }).element().querySelector('svg');
    const cardIcon = cardElement(cardId).querySelector('[data-card-header] svg');
    await expect
      .poll(() => page.getByRole('contentinfo').element().querySelector('svg'))
      .not.toBeNull();
    const statusIcon = page.getByRole('contentinfo').element().querySelector('svg');
    if (railIcon === null || cardIcon === null || statusIcon === null) {
      throw new Error('有个地方没画图标');
    }
    expect(renderedStrokeOf(railIcon)).toBeCloseTo(LARGE_STROKE_PX);
    expect(renderedStrokeOf(cardIcon)).toBeCloseTo(STROKE_PX);
    expect(renderedStrokeOf(statusIcon)).toBeCloseTo(STROKE_PX);
  });

  test('画布多到窄条放不下时只有画布列表滚动，新建画布和设置一直在；还有挡住的画布的那一头渐隐', async () => {
    const { runtime } = await renderWorkbench();
    for (let index = 0; index < MANY_CANVASES; index++) {
      await runtime.canvasList.dispatch('createCanvas', { name: `第 ${index} 张`, icon: 'code' });
    }
    // 最后一张画出来了，列表的高度才是 31 张画布的高度
    await expect
      .element(page.getByRole('button', { name: `第 ${MANY_CANVASES - 1} 张` }))
      .toBeInTheDocument();
    const rail = page.getByRole('navigation').element();
    const settings = settingsOf(rail);
    const list = page.getByRole('button', { name: '画布 1' }).element().parentElement;
    if (list === null) {
      throw new Error('窄条里没有画布列表');
    }
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    list.scrollTop = 0;
    await expect.poll(() => list.getAttribute('data-fade')).toBe('bottom');
    expect(getComputedStyle(list).maskImage).not.toBe('none');
    const settingsTop = settings.getBoundingClientRect().top;
    const addTop = page
      .getByRole('navigation')
      .getByRole('button', { name: '新建画布' })
      .element()
      .getBoundingClientRect().top;
    list.scrollTop = list.scrollHeight / HALF;
    await expect.poll(() => list.getAttribute('data-fade')).toBe('both');
    list.scrollTop = list.scrollHeight;
    await expect.poll(() => list.getAttribute('data-fade')).toBe('top');
    expect(settings.getBoundingClientRect().top).toBe(settingsTop);
    expect(
      page
        .getByRole('navigation')
        .getByRole('button', { name: '新建画布' })
        .element()
        .getBoundingClientRect().top,
    ).toBe(addTop);
    expect(settings.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      rail.getBoundingClientRect().bottom,
    );
  });

  test('画布区按一屏 32 列、16 行分格：测试窗口里一列 30 像素、一行 40 像素', async () => {
    await renderWorkbench();
    const areaBox = canvasArea().getBoundingClientRect();
    expect((areaBox.width - BOTH_SIDES * GRID_PAD) / 32).toBe(TEST_GRID.colPx);
    expect((areaBox.height - BOTH_SIDES * GRID_PAD) / 16).toBe(TEST_GRID.rowPx);
  });

  test('顶栏 40 像素高、横跨整个窗口、整条拖动窗口；里面只有当前画布的图标和名字', async () => {
    const { runtime } = await renderWorkbench();
    const titlebar = page.getByRole('banner');
    expect(titlebar.element().getBoundingClientRect()).toMatchObject({
      top: 0,
      left: 0,
      width: window.innerWidth,
      height: FRAME.titlebarHeight,
    });
    const titlebarStyle = getComputedStyle(titlebar.element());
    const region =
      titlebarStyle.getPropertyValue('app-region') ||
      titlebarStyle.getPropertyValue('-webkit-app-region');
    expect(region).toBe('drag');
    await expect.element(titlebar).toMatchTextContent(/^画布 1$/);
    expect(titlebar.getByRole('button').elements()).toEqual([]);
    await runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    await expect.element(titlebar).toMatchTextContent(/^第二张$/);
  });

  test('浏览器页面里没有红绿灯：顶栏小方块的圆心在 x=24，跟窄条图标、状态栏图标一条竖线', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, { col: 0, row: 0, w: 8, h: 8 });
    await userEvent.click(page.getByRole('group', { name: '这张卡' }).getByRole('textbox'));
    const tile = page.getByRole('banner').element().querySelector('[data-canvas-title] > span');
    const railIcon = page.getByRole('button', { name: '画布 1' }).element().querySelector('svg');
    await expect
      .poll(() => page.getByRole('contentinfo').element().querySelector('svg'))
      .not.toBeNull();
    const statusIcon = page.getByRole('contentinfo').element().querySelector('svg');
    expect(centerX(tile)).toBe(ICON_AXIS_X);
    expect(centerX(railIcon)).toBe(ICON_AXIS_X);
    expect(centerX(statusIcon)).toBe(ICON_AXIS_X);
  });

  test('画布名太长时顶栏省略后半截，最宽 280', async () => {
    const { runtime } = await renderWorkbench();
    const longName = '一个名字特别特别长、长到顶栏怎么也放不下、只好把后半截省略掉的画布'.repeat(2);
    await runtime.canvasList.dispatch('createCanvas', { name: longName, icon: 'code' });
    const title = page.getByRole('banner').element().querySelector('[data-canvas-title]');
    const name = title?.lastElementChild;
    await expect.poll(() => name?.textContent).toBe(longName);
    expect(title?.getBoundingClientRect().width).toBeLessThanOrEqual(TITLE_MAX_PX);
    if (name === null || name === undefined) {
      throw new Error('顶栏里没有画布名');
    }
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
  });

  test('英文环境下外壳文案用英文', async () => {
    await renderWorkbench({ locale: 'en' });
    await expect.element(page.getByRole('navigation', { name: 'Canvases' })).toBeInTheDocument();
    await expect
      .element(page.getByRole('region', { name: 'Canvas' }))
      .toMatchTextContent('This canvas is empty. Right-click to add a card.');
    await expect
      .element(page.getByRole('contentinfo', { name: 'Status bar' }))
      .toMatchTextContent(/Columns 1–32Cards: 0$/);
  });

  test('删掉最后一张画布：顶栏和状态栏空着，画布区还是那块圆角区域，写着「还没有画布」和「新建画布」；点它建「画布 1」并切过去', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId: activeCanvasIdOf(runtime) });
    const area = page.getByRole('region', { name: '画布' });
    await expect.element(area).toMatchTextContent(/^还没有画布新建画布$/);
    expect(page.getByRole('banner').element().textContent).toBe('');
    expect(page.getByRole('contentinfo').elements()).toEqual([]);
    expect(area.element().getBoundingClientRect().bottom).toBe(
      window.innerHeight - FRAME.statusHeight,
    );
    expect(getComputedStyle(area.element()).backgroundColor).toBe(CANVAS_RGB);
    await userEvent.click(area.getByRole('button', { name: '新建画布' }));
    await expect
      .element(page.getByRole('button', { name: '画布 1' }))
      .toHaveAttribute('aria-current', 'true');
    expect(runtime.canvasList.getState().canvases).toEqual([
      expect.objectContaining({ name: '画布 1', icon: CANVAS_ICONS[0] }),
    ]);
    await expect.element(area).toMatchTextContent('画布上还没有卡片：在空白处点右键新增');
  });

  test('一张画布都没有时点窄条的「+」照常新建，新画布成为当前画布', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId: activeCanvasIdOf(runtime) });
    await userEvent.click(page.getByRole('navigation').getByRole('button', { name: '新建画布' }));
    await userEvent.fill(page.getByRole('textbox', { name: '名字' }), '重新开始');
    await userEvent.keyboard('{Enter}');
    await expect
      .element(page.getByRole('button', { name: '重新开始' }))
      .toHaveAttribute('aria-current', 'true');
  });

  test('首次打开时预置的那张画布叫「主页」、用主页图标，名字跟着语言走', () => {
    expect(firstCanvasOf('zh-CN')).toEqual({ name: '主页', icon: 'house' });
    expect(firstCanvasOf('en')).toEqual({ name: 'Home', icon: 'house' });
  });
});

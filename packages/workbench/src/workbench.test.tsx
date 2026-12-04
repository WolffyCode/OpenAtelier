import '@openatelier/ui/theme.css';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CARD_GAP, GRID_PAD } from './canvas/grid-geometry.ts';
import railStyles from './rail/rail.module.css';
import { firstCanvasOf } from './rail/first-canvas.ts';
import { CANVAS_ICONS } from './rail/canvas-icons.ts';
import {
  activeCanvasIdOf,
  placeCard,
  RAIL_COLUMN_PX,
  renderWorkbench,
  TEST_GRID,
} from './testing.tsx';

// workbench.module.css 里顶上那条的高度，平台经 env(titlebar-area-height) 给；Mac 客户端的主进程定的是 40
const TITLEBAR_HEIGHT_VARIABLE = '--titlebar-height';
const MAC_TITLEBAR_PX = 40;

function cardTop(): number {
  return page.getByRole('group', { name: '这张卡' }).element().getBoundingClientRect().top;
}
// 图标栏自己 56 像素宽，左边留一个卡片间距：那一列一共 68 像素
const RAIL_WIDTH = 56;
const RAIL_BUTTON_PX = 40;
const BOTH_SIDES = 2;
// One Dark Pro Flat 的外框 #21252b 和卡片 #282c34
const FRAME_RGB = 'rgb(33, 37, 43)';
const ISLAND_RGB = 'rgb(40, 44, 52)';
const OPENIDEA_PROJECT_TINT = 'rgba(53, 116, 240, 0.22)';
const MANY_CANVASES = 30;
const RAIL_ICON_PX = 20;
const RAIL_ICON_STROKE = '1.5px';
const IDLE_CANVAS_ICON_RGB = 'rgb(206, 208, 214)';
const ACTIVE_CANVAS_ICON_RGB = 'rgb(250, 250, 250)';

describe('整个工作台', () => {
  test('首次打开：左边一列图标栏只有「画布 1」，右边是空画布和提示', async () => {
    const { runtime } = await renderWorkbench();
    await expect.element(page.getByRole('navigation', { name: '画布列表' })).toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: '画布 1' }))
      .toHaveAttribute('aria-current', 'true');
    const area = page.getByRole('region', { name: '画布' });
    await expect.element(area).toMatchTextContent('画布上还没有卡片：在空白处点右键新建');
    expect(runtime.canvasList.getState().canvases).toHaveLength(1);
    const railBox = page.getByRole('navigation').element().getBoundingClientRect();
    const areaBox = area.element().getBoundingClientRect();
    expect(railBox.width).toBe(RAIL_WIDTH);
    expect(areaBox.left).toBe(RAIL_COLUMN_PX);
  });

  test('图标栏是一张卡的样子：四周留着跟卡片一样的间距，有圆角、边框和一样的底色', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, { col: 0, row: 0, w: 8, h: 8 });
    const rail = page.getByRole('navigation').element();
    const railBox = rail.getBoundingClientRect();
    const cardBox = page.getByRole('group', { name: '这张卡' }).element().getBoundingClientRect();
    expect(railBox.left).toBe(CARD_GAP);
    expect(railBox.top).toBe(CARD_GAP);
    expect(cardBox.left - railBox.right).toBe(CARD_GAP);
    expect(window.innerHeight - railBox.bottom).toBe(CARD_GAP);
    const railStyle = getComputedStyle(rail);
    const cardInner = page.getByRole('group', { name: '这张卡' }).element().firstElementChild;
    if (!(cardInner instanceof HTMLElement)) {
      throw new Error('卡片没有内层');
    }
    const cardStyle = getComputedStyle(cardInner);
    expect(railStyle.borderRadius).toBe(cardStyle.borderRadius);
    expect(railStyle.backgroundColor).toBe(cardStyle.backgroundColor);
    expect(railStyle.borderTopWidth).toBe(cardStyle.borderTopWidth);
  });

  test('卡片和图标栏的底色是 One Dark Pro Flat 的 #282c34，比外框 #21252b 亮', async () => {
    const { runtime, container } = await renderWorkbench();
    await placeCard(runtime, { col: 0, row: 0, w: 8, h: 8 });
    const cardInner = page.getByRole('group').element().firstElementChild;
    const frame = container.firstElementChild;
    if (!(cardInner instanceof HTMLElement) || !(frame instanceof HTMLElement)) {
      throw new Error('没找到卡片内层或窗口外框');
    }
    expect(getComputedStyle(cardInner).backgroundColor).toBe(ISLAND_RGB);
    expect(getComputedStyle(page.getByRole('navigation').element()).backgroundColor).toBe(
      ISLAND_RGB,
    );
    expect(getComputedStyle(frame).backgroundColor).toBe(FRAME_RGB);
  });

  test('图标栏没有卡片标题栏上那些按钮，也不能拖动、缩放、关闭', async () => {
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
    const frame = container.firstElementChild;
    if (!(frame instanceof HTMLElement)) {
      throw new Error('没找到窗口外框');
    }
    const frameStyle = getComputedStyle(frame);
    expect(frameStyle.backgroundImage).toMatch(/^radial-gradient\(600px 300px at 0px 0px, /);
    expect(frameStyle.backgroundImage).toContain(OPENIDEA_PROJECT_TINT);
  });

  test('图标栏的按钮 40 像素见方；画布图标和设置图标都是 20 像素、线宽 1.5；画布图标平时是 #ced0d6，当前画布是白的', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    const idleCanvas = page.getByRole('button', { name: '画布 1' });
    const activeCanvas = page.getByRole('button', { name: '第二张' });
    await expect.element(activeCanvas).toHaveAttribute('aria-current', 'true');
    // 悬停的画布图标也是白的。前面跑过的测试可能把鼠标留在图标栏上，新画出来的按钮落在鼠标底下时，
    // 浏览器要过一会儿才补算悬停，早量晚量结果不一样：先把鼠标挪到画布上，定下没有悬停，再等颜色
    await userEvent.hover(page.getByRole('region', { name: '画布' }));
    const settings = page
      .getByRole('navigation')
      .element()
      .querySelector(`.${railStyles.settings ?? ''}`);
    for (const holder of [idleCanvas.element(), activeCanvas.element(), settings]) {
      expect(holder?.getBoundingClientRect().width).toBe(RAIL_BUTTON_PX);
      const icon = holder?.querySelector('svg');
      if (icon === null || icon === undefined) {
        throw new Error('图标栏里有个位置没画图标');
      }
      expect(icon.getBoundingClientRect().width).toBe(RAIL_ICON_PX);
      expect(getComputedStyle(icon).strokeWidth).toBe(RAIL_ICON_STROKE);
    }
    await expect.element(idleCanvas).toHaveStyle({ color: IDLE_CANVAS_ICON_RGB });
    await expect.element(activeCanvas).toHaveStyle({ color: ACTIVE_CANVAS_ICON_RGB });
  });

  test('画布多到图标栏放不下时只有画布列表滚动，设置不动', async () => {
    const { runtime } = await renderWorkbench();
    for (let index = 0; index < MANY_CANVASES; index++) {
      await runtime.canvasList.dispatch('createCanvas', { name: `第 ${index} 张`, icon: 'code' });
    }
    // 最后一张画出来了，列表的高度才是 31 张画布的高度
    await expect
      .element(page.getByRole('button', { name: `第 ${MANY_CANVASES - 1} 张` }))
      .toBeInTheDocument();
    const rail = page.getByRole('navigation').element();
    const settings = rail.querySelector(`.${railStyles.settings ?? ''}`);
    const list = page.getByRole('button', { name: '画布 1' }).element().parentElement;
    if (settings === null || list === null) {
      throw new Error('图标栏里少了设置或画布列表');
    }
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    const settingsTop = settings.getBoundingClientRect().top;
    list.scrollTop = list.scrollHeight;
    expect(settings.getBoundingClientRect().top).toBe(settingsTop);
    expect(settings.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      rail.getBoundingClientRect().bottom,
    );
  });

  test('画布区按一屏 32 列、16 行分格：测试窗口里一列 30 像素、一行 40 像素', async () => {
    await renderWorkbench();
    const areaBox = page.getByRole('region', { name: '画布' }).element().getBoundingClientRect();
    expect((areaBox.width - BOTH_SIDES * GRID_PAD) / 32).toBe(TEST_GRID.colPx);
    expect((areaBox.height - BOTH_SIDES * GRID_PAD) / 16).toBe(TEST_GRID.rowPx);
  });

  test('浏览器页面没有窗口按钮：顶上那条高 0，图标栏和第一行卡片离顶边一个卡片间距', async () => {
    const { container, runtime } = await renderWorkbench();
    await placeCard(runtime, { col: 0, row: 0, w: 8, h: 8 });
    const titlebar = container.firstElementChild?.firstElementChild;
    expect(titlebar?.getBoundingClientRect().height).toBe(0);
    expect(page.getByRole('navigation').element().getBoundingClientRect().top).toBe(CARD_GAP);
    expect(cardTop()).toBe(CARD_GAP);
  });

  test('平台在顶上给窗口按钮留了一条（Mac 客户端 40 像素）：那一整条空着，图标栏和第一行卡片从它下面开始', async () => {
    const { container, runtime } = await renderWorkbench();
    await placeCard(runtime, { col: 0, row: 0, w: 8, h: 8 });
    const frame = container.firstElementChild;
    if (!(frame instanceof HTMLElement)) {
      throw new Error('工作台没有外框');
    }
    // 测试浏览器里没有 env(titlebar-area-height)，直接给外框的这个变量一个 Mac 客户端的值；真窗口见 tests/desktop
    frame.style.setProperty(TITLEBAR_HEIGHT_VARIABLE, `${MAC_TITLEBAR_PX}px`);
    const titlebarBox = frame.firstElementChild?.getBoundingClientRect();
    expect(titlebarBox).toMatchObject({
      top: 0,
      left: 0,
      width: frame.clientWidth,
      height: MAC_TITLEBAR_PX,
    });
    expect(page.getByRole('navigation').element().getBoundingClientRect().top).toBe(
      MAC_TITLEBAR_PX,
    );
    // 画布区变矮了，卡片按新的行高重新摆
    await expect.poll(cardTop).toBe(MAC_TITLEBAR_PX);

    // 全屏时平台把这条收起来（高度 0），又回到离顶边一个卡片间距
    frame.style.setProperty(TITLEBAR_HEIGHT_VARIABLE, '0px');
    expect(frame.firstElementChild?.getBoundingClientRect().height).toBe(0);
    expect(page.getByRole('navigation').element().getBoundingClientRect().top).toBe(CARD_GAP);
    await expect.poll(cardTop).toBe(CARD_GAP);
  });

  test('英文环境下外壳文案用英文', async () => {
    await renderWorkbench({ locale: 'en' });
    await expect.element(page.getByRole('navigation', { name: 'Canvases' })).toBeInTheDocument();
    await expect
      .element(page.getByRole('region', { name: 'Canvas' }))
      .toMatchTextContent('This canvas is empty. Right-click to add a card.');
  });

  test('删掉最后一张画布：画布区写着「还没有画布」，下面一个「新建画布」按钮；点它建「画布 1」并切过去', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId: activeCanvasIdOf(runtime) });
    const area = page.getByRole('region', { name: '画布' });
    await expect.element(area).toMatchTextContent(/^还没有画布新建画布$/);
    await userEvent.click(area.getByRole('button', { name: '新建画布' }));
    await expect
      .element(page.getByRole('button', { name: '画布 1' }))
      .toHaveAttribute('aria-current', 'true');
    expect(runtime.canvasList.getState().canvases).toEqual([
      expect.objectContaining({ name: '画布 1', icon: CANVAS_ICONS[0] }),
    ]);
    await expect.element(area).toMatchTextContent('画布上还没有卡片：在空白处点右键新建');
  });

  test('一张画布都没有时点图标栏的「+」照常新建，新画布成为当前画布', async () => {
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

import '@openatelier/ui/theme.css';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { defaultCanvasName } from './messages.ts';
import { placeCard, renderWorkbench, TEST_GRID } from './testing.tsx';

const WINDOW_CONTROLS = 'windowControls';
// 图标栏自己 44 像素宽，左边留 8 像素的空白：那一列一共 52 像素
const RAIL_WIDTH = 44;
const RAIL_COLUMN = 52;
const CARD_GAP = 8;
const OPENIDEA_FRAME_RGB = 'rgb(38, 40, 44)';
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
    expect(areaBox.left).toBe(RAIL_COLUMN);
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

  test('窗口外框是 openidea 的底色 #26282c，左上角叠一片 600×300 的蓝色径向渐变', async () => {
    const { container } = await renderWorkbench();
    const frame = container.firstElementChild;
    if (!(frame instanceof HTMLElement)) {
      throw new Error('没找到窗口外框');
    }
    const frameStyle = getComputedStyle(frame);
    expect(frameStyle.backgroundColor).toBe(OPENIDEA_FRAME_RGB);
    expect(frameStyle.backgroundImage).toMatch(/^radial-gradient\(600px 300px at 0px 0px, /);
    expect(frameStyle.backgroundImage).toContain(OPENIDEA_PROJECT_TINT);
  });

  test('图标栏的画布图标和入口都是 20 像素、线宽 1.5；画布图标平时是 #ced0d6，当前画布是白的', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    const idleCanvas = page.getByRole('button', { name: '画布 1' });
    const activeCanvas = page.getByRole('button', { name: '第二张' });
    await expect.element(activeCanvas).toHaveAttribute('aria-current', 'true');
    // 悬停的画布图标也是白的。前面跑过的测试可能把鼠标留在图标栏上，新画出来的按钮落在鼠标底下时，
    // 浏览器要过一会儿才补算悬停，早量晚量结果不一样：先把鼠标挪到画布上，定下没有悬停，再等颜色
    await userEvent.hover(page.getByRole('region', { name: '画布' }));
    const home = page.getByRole('navigation').element().querySelector('[data-rail-entry="home"]');
    for (const holder of [idleCanvas.element(), activeCanvas.element(), home]) {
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

  test('画布多到图标栏放不下时只有画布列表滚动，主页和最底下的入口不动', async () => {
    const { runtime } = await renderWorkbench();
    for (let index = 0; index < MANY_CANVASES; index++) {
      await runtime.canvasList.dispatch('createCanvas', { name: `第 ${index} 张`, icon: 'code' });
    }
    // 最后一张画出来了，列表的高度才是 31 张画布的高度
    await expect
      .element(page.getByRole('button', { name: `第 ${MANY_CANVASES - 1} 张` }))
      .toBeInTheDocument();
    const rail = page.getByRole('navigation').element();
    const home = rail.querySelector('[data-rail-entry="home"]');
    const settings = rail.querySelector('[data-rail-entry="settings"]');
    const list = page.getByRole('button', { name: '画布 1' }).element().parentElement;
    if (home === null || settings === null || list === null) {
      throw new Error('图标栏里少了主页、设置或画布列表');
    }
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    const homeTop = home.getBoundingClientRect().top;
    const settingsTop = settings.getBoundingClientRect().top;
    list.scrollTop = list.scrollHeight;
    expect(home.getBoundingClientRect().top).toBe(homeTop);
    expect(settings.getBoundingClientRect().top).toBe(settingsTop);
    expect(settings.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      rail.getBoundingClientRect().bottom,
    );
  });

  test('画布区按一屏 32 列、16 行分格：测试窗口里一列 30 像素、一行 40 像素', async () => {
    await renderWorkbench();
    const areaBox = page.getByRole('region', { name: '画布' }).element().getBoundingClientRect();
    expect((areaBox.width - 8) / 32).toBe(TEST_GRID.colPx);
    expect((areaBox.height - 8) / 16).toBe(TEST_GRID.rowPx);
  });

  test('浏览器页面没有红绿灯那一条；有窗口按钮的平台在顶上留一条', async () => {
    const { container } = await renderWorkbench();
    const browserWindow = container.firstElementChild;
    expect(browserWindow?.getAttribute('data-has-titlebar')).toBe('false');
    expect(browserWindow?.children).toHaveLength(3);
  });

  test('平台有窗口按钮时，顶上多一条标题栏，图标栏和画布排在它下面', async () => {
    const { container } = await renderWorkbench({
      platform: { has: (capability) => capability === WINDOW_CONTROLS },
    });
    const macWindow = container.firstElementChild;
    expect(macWindow?.getAttribute('data-has-titlebar')).toBe('true');
    const titlebar = macWindow?.firstElementChild;
    expect(titlebar?.getBoundingClientRect().height).toBe(28);
    const railBox = page.getByRole('navigation').element().getBoundingClientRect();
    expect(railBox.top).toBe(28 + CARD_GAP);
  });

  test('英文环境下外壳文案用英文', async () => {
    await renderWorkbench({ locale: 'en' });
    await expect.element(page.getByRole('navigation', { name: 'Canvases' })).toBeInTheDocument();
    await expect
      .element(page.getByRole('region', { name: 'Canvas' }))
      .toMatchTextContent('This canvas is empty. Right-click to add a card.');
  });

  test('第几张画布的默认名字跟着语言走', () => {
    expect(defaultCanvasName('zh-CN', 3)).toBe('画布 3');
    expect(defaultCanvasName('en', 2)).toBe('Canvas 2');
  });
});

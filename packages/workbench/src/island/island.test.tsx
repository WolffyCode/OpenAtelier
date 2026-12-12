import '@openatelier/ui/theme.css';
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { firePointer, movePointer, releasePointer, type Point } from '../pointer-testing.ts';
import {
  activeCanvasOf,
  canvasArea,
  cardElement,
  coveredCornersOf,
  placeCard,
  renderWorkbench,
  shellPrefKey,
} from '../testing.tsx';

const island = page.getByRole('toolbar', { name: '浮岛' });
// 收成圆点时浮岛 inert、不在无障碍树里，按角色找不到；量位置、看样式按 data 属性找
const ISLAND_SELECTOR = '[data-island-edge]';
const dot = page.getByRole('button', { name: /浮层藏起来了/ });
// 浮岛离画布区边上 12（island-geometry.ts 的 ISLAND_MARGIN）
const MARGIN = 12;
// 放大的卡让开浮岛那一条：下边 56、竖着贴边 58（设计第 10.2 节）
const HORIZONTAL_BAND = 56;
const VERTICAL_BAND = 58;
const PLACEMENT_KEY = shellPrefKey('island-placement');
const HIDE_OVERLAYS = '{Meta>}{Backslash}{/Meta}';
// 设置开着时圆点那一圈细环是项目蓝 --oa-project #3574f0
const PROJECT_RGB = 'rgb(53, 116, 240)';
// 在浮岛的按钮上挪不到 4 像素不算拖
const UNDER_THRESHOLD_PX = 3;

afterEach(() => {
  // 浮岛的位置记在这台电脑上（localStorage），不带进下一条用例
  localStorage.removeItem(PLACEMENT_KEY);
});

function islandElement(): HTMLElement {
  const element = document.querySelector<HTMLElement>(ISLAND_SELECTOR);
  if (element === null) {
    throw new Error('找不到浮岛');
  }
  return element;
}

/** 圆点：没收起时 inert、不在无障碍树里，量样式按 data 属性找。 */
function dotElement(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-island-dot]');
  if (element === null) {
    throw new Error('找不到圆点');
  }
  return element;
}

function boxOf(element: Element): DOMRect {
  return element.getBoundingClientRect();
}

// 浮岛停在每条边的两头：0 是起点那一头，1 是另一头
const SETTINGS_CORNER_PLACEMENTS = (['top', 'right', 'bottom', 'left'] as const).flatMap((edge) => [
  { edge, ratio: 0 },
  { edge, ratio: 1 },
]);
const EDGE_NAMES = { top: '上', right: '右', bottom: '下', left: '左' } as const;
// 窗口小于 760 × 560 时面板离边只留 12，浮岛停的那条边要另外让开浮岛（需求 0219）
const SMALL_WINDOW = { width: 720, height: 540 } as const;
const SETTINGS_WINDOWS = [
  { name: '默认窗口', size: null },
  { name: '小窗口 720 × 540', size: SMALL_WINDOW },
] as const;
// 面板跟浮岛（圆点）之间至少隔 8
const ISLAND_PANEL_GAP = 8;
const settingsPanel = page.getByRole('dialog', { name: '设置' });

/** 等设置面板长完：长的时候在缩放，量出来的四个角是半路上的，会躲开浮岛。 */
async function panelSettled(): Promise<void> {
  await expect.element(settingsPanel).toBeVisible();
  const animations = settingsPanel.element().getAnimations();
  await Promise.all(animations.map((animation) => animation.finished));
}

/** 换窗口大小；`null` 是不换（照 renderWorkbench 摆好的）。 */
async function resizeWindowTo(
  size: { readonly width: number; readonly height: number } | null,
): Promise<void> {
  if (size !== null) {
    await page.viewport(size.width, size.height);
  }
}

function gripOf(): HTMLElement {
  const grip = islandElement().querySelector<HTMLElement>('[data-island-grip]');
  if (grip === null) {
    throw new Error('浮岛上没有握把');
  }
  return grip;
}

function gripCenter(): Point {
  const box = boxOf(gripOf());
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** 从握把把浮岛拖到 `to`，松手。 */
function dragGripTo(to: Point): void {
  const from = gripCenter();
  firePointer('pointerdown', gripOf(), from);
  movePointer(to);
  releasePointer(to);
}

/** 按 ⌘\：先点一下画布区空白处，让按键进到这个页面（新开的测试页面里第一下按键收不到）。 */
async function pressHideOverlays(): Promise<void> {
  await userEvent.click(canvasArea(), { position: { x: 20, y: 20 } });
  await userEvent.keyboard(HIDE_OVERLAYS);
}

/** 浮岛贴在画布区右下角：右边、下边都离画布区 12。 */
async function expectAtBottomRight(): Promise<void> {
  const area = boxOf(canvasArea());
  await expect.poll(() => boxOf(islandElement()).right).toBeCloseTo(area.right - MARGIN, 0);
  expect(boxOf(islandElement()).bottom).toBeCloseTo(area.bottom - MARGIN, 0);
}

describe('浮岛（需求 0195）', () => {
  test('取代了状态栏：默认在画布区右下角，写着卡数、缩放比例；有叠着的才出「n 张叠着」', async () => {
    const { runtime } = await renderWorkbench();
    expect(page.getByRole('contentinfo').elements()).toEqual([]);
    await placeCard(runtime, { x: 12, y: 12, w: 200, h: 200 });
    // 前面是画布按钮写着的「画布 1」（需求 0196）
    await expect.poll(() => islandElement().textContent).toBe('画布 11100%');
    await placeCard(runtime, { x: 100, y: 100, w: 200, h: 200 });
    await expect.poll(() => islandElement().textContent).toBe('画布 12100%2张叠着');
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 0.5 } });
    await expect.poll(() => islandElement().textContent).toBe('画布 1250%2张叠着');
    await expectAtBottomRight();
  });

  test('从握把拖：一动浮岛就跟着指针走，虚线框标出会贴到哪；松手贴到最近的边，停在松手的位置', async () => {
    await renderWorkbench();
    await expectAtBottomRight();
    const area = boxOf(canvasArea());
    const from = gripCenter();
    const before = boxOf(islandElement());
    firePointer('pointerdown', gripOf(), from);
    // 握把一动就算：挪 1 像素浮岛就跟着走
    movePointer({ x: from.x - 1, y: from.y });
    expect(boxOf(islandElement()).left).toBeCloseTo(before.left - 1, 0);
    const target = { x: area.left + area.width / 2, y: area.bottom - 40 };
    movePointer(target);
    const ghost = document.querySelector('[data-island-layer] > div[data-shown="true"]');
    expect(ghost).not.toBeNull();
    releasePointer(target);
    await expect.poll(() => islandElement().dataset.islandEdge).toBe('bottom');
    // 松手后滑过去：等滑到了再量
    await expect.poll(() => boxOf(islandElement()).bottom).toBeCloseTo(area.bottom - MARGIN, 0);
    expect(boxOf(islandElement()).right).toBeLessThan(area.right - MARGIN - 100);
    expect(document.querySelector('[data-island-layer] > div[data-shown="true"]')).toBeNull();
  });

  test('拖到左边松手：竖着贴在左边，位置记在这台电脑上；双击握把回右下角', async () => {
    await renderWorkbench();
    const area = boxOf(canvasArea());
    dragGripTo({ x: area.left + 20, y: area.top + area.height / 2 });
    await expect.poll(() => islandElement().dataset.orientation).toBe('vertical');
    expect(islandElement().dataset.islandEdge).toBe('left');
    await expect.poll(() => boxOf(islandElement()).left).toBeCloseTo(area.left + MARGIN, 0);
    expect(JSON.parse(localStorage.getItem(PLACEMENT_KEY) ?? 'null')).toMatchObject({
      edge: 'left',
    });

    await userEvent.dblClick(gripOf());
    await expect.poll(() => islandElement().dataset.islandEdge).toBe('bottom');
    await expectAtBottomRight();
    expect(JSON.parse(localStorage.getItem(PLACEMENT_KEY) ?? 'null')).toEqual({
      edge: 'bottom',
      ratio: 1,
    });
  });

  test('再打开时浮岛停在这台电脑上记着的位置；记着的认不出来就回右下角', async () => {
    localStorage.setItem(PLACEMENT_KEY, JSON.stringify({ edge: 'top', ratio: 0 }));
    await renderWorkbench();
    const area = boxOf(canvasArea());
    await expect.poll(() => boxOf(islandElement()).top).toBeCloseTo(area.top + MARGIN, 0);
    expect(boxOf(islandElement()).left).toBeCloseTo(area.left + MARGIN, 0);
  });

  test('记着的位置认不出来（格式变了、被改坏了）：当没记过，回右下角', async () => {
    localStorage.setItem(PLACEMENT_KEY, JSON.stringify({ edge: 'middle', ratio: 2 }));
    await renderWorkbench();
    expect(islandElement().dataset.islandEdge).toBe('bottom');
    await expectAtBottomRight();
  });

  test('拖动中按 Esc：浮岛回原处，位置不变', async () => {
    await renderWorkbench();
    const area = boxOf(canvasArea());
    const from = gripCenter();
    firePointer('pointerdown', gripOf(), from);
    movePointer({ x: area.left + 100, y: area.top + 100 });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    releasePointer({ x: area.left + 100, y: area.top + 100 });
    await expectAtBottomRight();
    expect(islandElement().dataset.islandEdge).toBe('bottom');
    expect(localStorage.getItem(PLACEMENT_KEY)).toBeNull();
  });

  test('从卡数上按下挪不到 4 像素不算拖；挪过了照样拖得动', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, { x: 12, y: 12, w: 200, h: 200 });
    const count = islandElement().querySelector('[data-card-count]');
    if (count === null) {
      throw new Error('浮岛上没有卡数');
    }
    const before = boxOf(islandElement());
    const from = { x: boxOf(count).left + 4, y: boxOf(count).top + 4 };
    firePointer('pointerdown', count, from);
    movePointer({ x: from.x - UNDER_THRESHOLD_PX, y: from.y });
    expect(boxOf(islandElement()).left).toBe(before.left);
    const area = boxOf(canvasArea());
    const top = { x: area.left + area.width / 2, y: area.top + 30 };
    movePointer(top);
    releasePointer(top);
    await expect.poll(() => islandElement().dataset.islandEdge).toBe('top');
    await expect.poll(() => boxOf(islandElement()).top).toBeCloseTo(area.top + MARGIN, 0);
  });

  test('窗口变了：浮岛按它在边上的比例重新摆，不跑出画布区', async () => {
    await renderWorkbench();
    const area = boxOf(canvasArea());
    dragGripTo({ x: area.left + area.width / 2, y: area.bottom - 30 });
    await expect.poll(() => islandElement().dataset.islandEdge).toBe('bottom');
    const placed = boxOf(islandElement());
    const ratioBefore =
      (placed.left - area.left - MARGIN) / (area.width - 2 * MARGIN - placed.width);
    await page.viewport(window.innerWidth - 300, window.innerHeight - 200);
    const smaller = boxOf(canvasArea());
    await expect.poll(() => boxOf(islandElement()).bottom).toBeCloseTo(smaller.bottom - MARGIN, 0);
    const moved = boxOf(islandElement());
    const ratioAfter =
      (moved.left - smaller.left - MARGIN) / (smaller.width - 2 * MARGIN - moved.width);
    expect(ratioAfter).toBeCloseTo(ratioBefore, 2);
    expect(moved.right).toBeLessThanOrEqual(smaller.right - MARGIN + 1);
  });

  test('⌘\\ 收成圆点、停在原处；点圆点或再按一次回来；收起时不能拖', async () => {
    await renderWorkbench();
    await expectAtBottomRight();
    const area = boxOf(canvasArea());
    await pressHideOverlays();
    await expect.element(dot).toBeVisible();
    await expect.poll(() => getComputedStyle(islandElement()).visibility).toBe('hidden');
    const dotBox = boxOf(dot.element());
    expect(dotBox.right).toBeCloseTo(area.right - MARGIN, 0);
    expect(dotBox.bottom).toBeCloseTo(area.bottom - MARGIN, 0);

    await userEvent.click(dot);
    await expect.poll(() => getComputedStyle(islandElement()).visibility).toBe('visible');
    await expect.poll(() => getComputedStyle(dotElement()).visibility).toBe('hidden');

    await pressHideOverlays();
    await expect.element(dot).toBeVisible();
    dragGripTo({ x: area.left + 20, y: area.top + 20 });
    expect(islandElement().dataset.islandEdge).toBe('bottom');
    await pressHideOverlays();
    await expect.poll(() => getComputedStyle(islandElement()).visibility).toBe('visible');
  });

  test('收起、展开都以圆点为原点缩放：浮岛缩进圆点里，不是一下子没了', async () => {
    await renderWorkbench();
    await expectAtBottomRight();
    await pressHideOverlays();
    const style = getComputedStyle(islandElement());
    expect(style.transitionProperty).toContain('scale');
    await expect.poll(() => getComputedStyle(islandElement()).scale).toBe('0.2');
    const dotBox = boxOf(dot.element());
    const [originX, originY] = style.transformOrigin.split(' ').map(Number.parseFloat);
    const layerBox = boxOf(islandElement().parentElement ?? islandElement());
    expect((originX ?? 0) + layerBox.left).toBeCloseTo(dotBox.left + dotBox.width / 2, 0);
    expect((originY ?? 0) + layerBox.top).toBeCloseTo(dotBox.top + dotBox.height / 2, 0);
  });

  test('放大一张卡：让开浮岛那一条，浮岛在下边让下面 56，竖着贴在左边让左边 58', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, { x: 12, y: 12, w: 200, h: 200 });
    const area = boxOf(canvasArea());
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId });
    await expect
      .poll(() => boxOf(cardElement(cardId)).bottom)
      .toBeCloseTo(area.bottom - HORIZONTAL_BAND, 0);
    await expect.poll(() => boxOf(cardElement(cardId)).top).toBeCloseTo(area.top, 0);

    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId: null });
    dragGripTo({ x: area.left + 20, y: area.top + area.height / 2 });
    await expect.poll(() => islandElement().dataset.islandEdge).toBe('left');
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId });
    await expect
      .poll(() => boxOf(cardElement(cardId)).left)
      .toBeCloseTo(area.left + VERTICAL_BAND, 0);
    await expect.poll(() => boxOf(cardElement(cardId)).bottom).toBeCloseTo(area.bottom, 0);
  });

  test('⌘\\ 收成圆点时放大的卡不再让开浮岛那一条，铺到画布区底；展开回来又让', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, { x: 12, y: 12, w: 200, h: 200 });
    const area = boxOf(canvasArea());
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId });
    await expect
      .poll(() => boxOf(cardElement(cardId)).bottom)
      .toBeCloseTo(area.bottom - HORIZONTAL_BAND, 0);
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect.element(dot).toBeVisible();
    await expect.poll(() => boxOf(cardElement(cardId)).bottom).toBeCloseTo(area.bottom, 0);
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect
      .poll(() => boxOf(cardElement(cardId)).bottom)
      .toBeCloseTo(area.bottom - HORIZONTAL_BAND, 0);
  });

  test('开着设置时浮岛只留握把、「← 画布 1」和亮着的齿轮，跟着收窄；关掉设置回来（需求 0196）', async () => {
    const { runtime } = await renderWorkbench();
    await expectAtBottomRight();
    const before = boxOf(islandElement());
    runtime.settings.toggle();
    await expect.element(island.getByRole('button', { name: '回到「画布 1」' })).toBeVisible();
    const labels = island.getByRole('button').elements();
    expect(labels.map((button) => button.getAttribute('aria-label'))).toEqual([
      '回到「画布 1」',
      '设置',
    ]);
    await expect
      .element(island.getByRole('button', { name: '设置' }))
      .toHaveAttribute('aria-current', 'true');
    // 还贴在右下角：右边不动，只是变窄
    await expect.poll(() => boxOf(islandElement()).width).toBeLessThan(before.width);
    await expect.poll(() => boxOf(islandElement()).right).toBeCloseTo(before.right, 0);
    runtime.settings.toggle();
    await expect.element(island.getByRole('button', { name: '画布列表' })).toBeVisible();
  });
  // 浮岛贴着四条边、停在两头各摆一次，大窗口和 720 × 540 的小窗口各一组：设置面板四个角往里缩一点都点得到，
  // 不落在浮岛上（面板在浮岛停的那条边让开到浮岛里侧再隔 8，需求 0219）
  for (const windowSize of SETTINGS_WINDOWS) {
    for (const placement of SETTINGS_CORNER_PLACEMENTS) {
      test(`开着设置时设置面板不被浮岛压着：${windowSize.name}，浮岛贴${EDGE_NAMES[placement.edge]}边、停在 ${String(placement.ratio)}，四个角都点得到`, async () => {
        localStorage.setItem(PLACEMENT_KEY, JSON.stringify(placement));
        const { runtime } = await renderWorkbench();
        await resizeWindowTo(windowSize.size);
        runtime.settings.toggle();
        await panelSettled();
        expect(coveredCornersOf(settingsPanel.element())).toEqual([]);
      });
    }
  }

  test('小窗口里浮岛收成圆点再打开设置：面板让开圆点，四个角都点得到', async () => {
    const { runtime } = await renderWorkbench();
    await resizeWindowTo(SMALL_WINDOW);
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect.element(dot).toBeVisible();
    runtime.settings.toggle();
    await panelSettled();
    expect(coveredCornersOf(settingsPanel.element())).toEqual([]);
    expect(boxOf(settingsPanel.element()).bottom).toBeLessThanOrEqual(
      boxOf(dotElement()).top - ISLAND_PANEL_GAP,
    );
  });

  test('设置开着时 ⌘\\ 被设置截下、浮岛不收（设置设计第 6 节）', async () => {
    const { runtime } = await renderWorkbench();
    runtime.settings.toggle();
    await expect.element(island.getByRole('button', { name: '回到「画布 1」' })).toBeVisible();
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect.element(island.getByRole('button', { name: '回到「画布 1」' })).toBeVisible();
    expect(dotElement().inert).toBe(true);
  });

  test('打开设置前就收成圆点的：开着时还是圆点、加一圈项目蓝细环；点圆点展开成设置态，不关设置', async () => {
    const { runtime } = await renderWorkbench();
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect.element(dot).toBeVisible();
    expect(getComputedStyle(dotElement()).boxShadow).not.toContain(PROJECT_RGB);
    runtime.settings.toggle();
    await expect.element(page.getByRole('region', { name: '设置' })).toBeVisible();
    await expect.element(dot).toBeVisible();
    expect(getComputedStyle(dotElement()).boxShadow).toContain(PROJECT_RGB);
    await dot.click();
    await expect.element(island.getByRole('button', { name: '回到「画布 1」' })).toBeVisible();
    expect(runtime.settings.getState().isOpen).toBe(true);
  });

  test('浮岛贴在左边时，开着的设置面板在浮岛右边', async () => {
    localStorage.setItem(PLACEMENT_KEY, JSON.stringify({ edge: 'left', ratio: 0.5 }));
    const { runtime } = await renderWorkbench();
    runtime.settings.toggle();
    const settingsRegion = page.getByRole('region', { name: '设置' });
    await expect.element(settingsRegion).toBeVisible();
    await expect
      .poll(() => boxOf(settingsRegion.element()).left)
      .toBeGreaterThanOrEqual(boxOf(islandElement()).right);
  });
});

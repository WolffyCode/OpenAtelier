import '@openatelier/ui/theme.css';
import {
  BLANK_CARD_SIZE,
  cardPixelSize,
  PARK_MS,
  SETTLE_AFTER_ZOOM_MS,
  startWorkbench,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { centerOf, pressAndDrag, releasePointer } from '../pointer-testing.ts';
import {
  activeCanvasOf,
  cameraOnScreen,
  canvasArea,
  cardElement,
  cardLocator,
  cardStateOf,
  clientPointOf,
  placeCard,
  renderWorkbench,
  TEST_GRID,
  testWorkbenchOptions,
  waitForNextWheelGesture,
} from '../testing.tsx';

const TEST_CELL = { w: TEST_GRID.colPx, h: TEST_GRID.rowPx };
const SMALL_CARD = { x: 12, y: 12, w: 228, h: 308 };
const EMPTY_HINT = '画布上还没有卡片：在空白处点右键新增';
const newCardMenu = page.getByRole('menu', { name: '新增卡片' });
const cards = page.getByRole('group', { name: '这张卡' });

function fireWheel(target: Element, init: WheelEventInit): WheelEvent {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

// 缩放时指针对着的世界里那一点
const ZOOM_ANCHOR = { x: 100, y: 150 };

/** 指针在 {@link ZOOM_ANCHOR} 上，按着 `modifier` 往放大的方向滚一下。 */
function zoomInWheelAtAnchor(target: Element, modifier: WheelEventInit): WheelEvent {
  const anchor = clientPointOf(ZOOM_ANCHOR);
  return fireWheel(target, { deltaY: -100, clientX: anchor.x, clientY: anchor.y, ...modifier });
}

/** 镜头以 {@link ZOOM_ANCHOR} 为中心放大了：比例大于 100%，那一点还在原来的屏幕位置。 */
function expectZoomedInAroundAnchor(): void {
  const anchor = clientPointOf(ZOOM_ANCHOR);
  const camera = cameraOnScreen();
  expect(camera.zoom).toBeGreaterThan(1);
  const stillThere = clientPointOf(ZOOM_ANCHOR, camera);
  expect(stillThere.x).toBeCloseTo(anchor.x, 1);
  expect(stillThere.y).toBeCloseTo(anchor.y, 1);
}

/** 在画布区里相对左上角的 `point` 处点右键。 */
async function rightClickAt(point: { x: number; y: number }): Promise<void> {
  await userEvent.click(canvasArea(), { button: 'right', position: point });
}

/** 在便签里写 60 行，竖着放不下。 */
async function fillNoteWithLines(cardId: CardId): Promise<HTMLTextAreaElement> {
  const textBox = cardLocator(cardId).getByRole('textbox');
  const lines = Array.from({ length: 60 }, (_, line) => `第 ${line} 行`);
  await userEvent.fill(textBox, lines.join('\n'));
  const textArea = textBox.element();
  if (!(textArea instanceof HTMLTextAreaElement)) {
    throw new Error('便签里应该是一个多行文字框');
  }
  return textArea;
}

function headerOf(cardId: CardId): Element {
  const header = cardElement(cardId).querySelector('[data-card-header]');
  if (header === null) {
    throw new Error('卡上没有标题栏');
  }
  return header;
}

/** 某个点上压在最上面的是哪张卡。 */
function cardIdAtPoint(point: { x: number; y: number }): string | null {
  const element = document.elementFromPoint(point.x, point.y);
  return element?.closest('[data-card-id]')?.getAttribute('data-card-id') ?? null;
}

/** 这张卡的框画没画在页面上（需求 0023：离眼前远的卡不画）。 */
function isDrawn(cardId: CardId): boolean {
  return document.querySelector(`[data-card-id="${cardId}"]`) !== null;
}

/** 离开眼前、还没卸掉的卡（需求 0193）：还挂着，标着 `data-parked`。 */
function isParked(cardId: CardId): boolean {
  return document.querySelector(`[data-card-id="${cardId}"][data-parked="true"]`) !== null;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

// 假时钟下 expect.poll 不走（它靠 setTimeout）：按帧等，最多等这么多帧
const MAX_WAIT_FRAMES = 60;

/** 一帧一帧地等到 `check` 成立；等够 {@link MAX_WAIT_FRAMES} 帧还不成立就返回 false。 */
async function framesUntil(check: () => boolean): Promise<boolean> {
  for (let frame = 0; frame < MAX_WAIT_FRAMES; frame += 1) {
    if (check()) {
      return true;
    }
    await nextFrame();
  }
  return check();
}

// 页签的模型此刻是不是活动的：视口外的卡、切走的画布暂停
function isTabActive(runtime: WorkbenchRuntime, tabId: TabId): boolean {
  const content = runtime.componentHost.content(tabId);
  return content?.status === 'ready' && content.model.isActive;
}

describe('右键画布空白处新增卡片（需求 0186）', () => {
  test('菜单里「新增卡片」，下面是整理那三种（空画布上都点不了，需求 0194）；点新增卡片在右键点的地方新建一张 8 × 8 格的空白卡，左上角就在点的地方', async () => {
    const { runtime } = await renderWorkbench();
    await rightClickAt({ x: 500, y: 200 });
    await expect.element(newCardMenu).toBeInTheDocument();
    const labels = newCardMenu
      .getByRole('menuitem')
      .elements()
      .map((item) => item.textContent);
    expect(labels).toEqual(['新增卡片', '解开叠住的卡', '排成一行', '排成网格']);
    const disabled = newCardMenu
      .getByRole('menuitem')
      .elements()
      .map((item) => item.getAttribute('aria-disabled'));
    expect(disabled).toEqual(['false', 'true', 'true', 'true']);
    await userEvent.click(page.getByRole('menuitem', { name: '新增卡片' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    const [created] = activeCanvasOf(runtime).getState().cards;
    expect(created?.tabs).toEqual([{ id: created?.activeTabId, kind: 'blank' }]);
    expect(created?.rect).toEqual({ x: 500, y: 200, ...cardPixelSize(BLANK_CARD_SIZE, TEST_CELL) });
    const card = cards.element();
    expect(card.getAttribute('data-movable')).toBe('true');
    expect(card.querySelectorAll('[data-edge]')).toHaveLength(8);
    expect(page.getByText(EMPTY_HINT).elements()).toHaveLength(0);
  });

  test('一种卡片类型都没登记时照样能新增，空白卡里写着「还没有插件提供卡片」', async () => {
    const runtime = await startWorkbench(testWorkbenchOptions());
    await renderWorkbench({ runtime });
    await rightClickAt({ x: 100, y: 100 });
    await userEvent.click(page.getByRole('menuitem', { name: '新增卡片' }));
    await expect.element(cards.getByText('还没有插件提供卡片')).toBeInTheDocument();
  });

  test('在卡片上点右键不弹「新增卡片」', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    await userEvent.click(cardLocator(cardId).getByRole('textbox'), { button: 'right' });
    expect(newCardMenu.elements()).toHaveLength(0);
  });
});

describe('世界层和叠放（需求 0186）', () => {
  test('卡片按世界坐标摆：屏幕上的位置是镜头换算出来的；镜头挪了、缩放了，卡跟着走', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, { x: 300, y: 100, w: 240, h: 200 });
    const box = cardElement(cardId).getBoundingClientRect();
    const expected = clientPointOf({ x: 300, y: 100 });
    expect(box).toMatchObject({ left: expected.x, top: expected.y, width: 240, height: 200 });
    const camera = { x: 100, y: -50, zoom: 0.5 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera });
    await expect.poll(() => cameraOnScreen()).toEqual(camera);
    const moved = cardElement(cardId).getBoundingClientRect();
    const movedTo = clientPointOf({ x: 300, y: 100 }, camera);
    expect(moved.left).toBeCloseTo(movedTo.x);
    expect(moved.top).toBeCloseTo(movedTo.y);
    expect(moved.width).toBeCloseTo(120);
  });

  test('叠在一起时叠放先后大的盖在上面；点一下下面那张，它就排到最上面，选中它（蓝边框）', async () => {
    const { runtime } = await renderWorkbench();
    const below = await placeCard(runtime, { x: 12, y: 12, w: 300, h: 300 });
    const above = await placeCard(runtime, { x: 150, y: 150, w: 300, h: 300 });
    const overlap = clientPointOf({ x: 250, y: 250 });
    expect(cardIdAtPoint(overlap)).toBe(above);
    await userEvent.click(headerOf(below), { position: { x: 10, y: 10 } });
    await expect.poll(() => cardIdAtPoint(overlap)).toBe(below);
    expect(cardStateOf(runtime, below).z).toBeGreaterThan(cardStateOf(runtime, above).z);
    expect(cardElement(below).getAttribute('data-focused')).toBe('true');
  });

  test('网格点平时看不见、镜头停下才重画；拖卡时浮现，按当时的镜头马上画，间距是半格乘缩放', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    const dots = document.querySelector<HTMLElement>('[data-grid-dots]');
    expect(dots?.getAttribute('data-visible')).toBe('false');
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 2 } });
    await expect.poll(() => cameraOnScreen().zoom).toBe(2);
    // 看不见时不跟着每一帧改，镜头停下以后才改一次
    expect(dots?.style.backgroundSize).not.toBe(
      `${String(TEST_GRID.colPx)}px ${String(TEST_GRID.rowPx)}px`,
    );
    await expect
      .poll(() => dots?.style.backgroundSize)
      .toBe(`${String(TEST_GRID.colPx)}px ${String(TEST_GRID.rowPx)}px`);
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 1 } });
    await expect.poll(() => cameraOnScreen().zoom).toBe(1);
    // 镜头刚换、还没停够就拖：亮起来时按当时的镜头马上画
    const header = centerOf(headerOf(cardId));
    pressAndDrag(headerOf(cardId), header, { x: header.x + 40, y: header.y });
    await expect.poll(() => dots?.getAttribute('data-visible')).toBe('true');
    expect(dots?.style.backgroundSize).toBe(
      `${String(TEST_GRID.colPx / 2)}px ${String(TEST_GRID.rowPx / 2)}px`,
    );
    releasePointer({ x: header.x + 40, y: header.y });
  });
});

describe('平移和滚轮（需求 0186）', () => {
  test('按住空白处拖动平移画布，同时取消选中；拖动中按 Esc 回到原来的镜头', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    await userEvent.click(headerOf(cardId), { position: { x: 10, y: 10 } });
    const from = clientPointOf({ x: 600, y: 400 });
    pressAndDrag(canvasArea(), from, { x: from.x - 150, y: from.y - 40 });
    expect(cameraOnScreen()).toMatchObject({ x: 150, y: 40 });
    await expect.poll(() => cardElement(cardId).getAttribute('data-focused')).toBe('false');
    await userEvent.keyboard('{Escape}');
    expect(cameraOnScreen()).toMatchObject({ x: 0, y: 0 });
  });

  test('在卡片里按下拖动不平移画布', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    const textArea = cardLocator(cardId).getByRole('textbox').element();
    const box = textArea.getBoundingClientRect();
    pressAndDrag(textArea, { x: box.left + 5, y: box.top + 5 }, { x: box.left - 100, y: box.top });
    releasePointer({ x: box.left - 100, y: box.top });
    expect(cameraOnScreen()).toMatchObject({ x: 0, y: 0 });
  });

  test('没选中卡时，指针在卡上滚轮也是平移画布，横竖都走，内容不动', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    const textArea = await fillNoteWithLines(cardId);
    const scrolledBefore = textArea.scrollTop;
    const event = fireWheel(textArea, { deltaX: 30, deltaY: 120 });
    expect(event.defaultPrevented).toBe(true);
    expect(cameraOnScreen()).toMatchObject({ x: 30, y: 120 });
    expect(textArea.scrollTop).toBe(scrolledBefore);
  });

  test('选中了卡、指针在它的内容上：滚轮交给内容，画布不动；指针在它的标题栏或别处：照样平移画布', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    const textArea = await fillNoteWithLines(cardId);
    await userEvent.click(textArea);
    const onContent = fireWheel(textArea, { deltaY: 120 });
    expect(onContent.defaultPrevented).toBe(false);
    expect(cameraOnScreen()).toMatchObject({ x: 0, y: 0 });
    // 一下手势里主人不换：等这一下过去（事件间隔超过 220 毫秒）再滚标题栏，才算新的一下
    await waitForNextWheelGesture();
    const onHeader = fireWheel(headerOf(cardId), { deltaY: 80 });
    expect(onHeader.defaultPrevented).toBe(true);
    expect(cameraOnScreen()).toMatchObject({ x: 0, y: 80 });
  });

  test('按住 Shift 的鼠标滚轮横着平移', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    fireWheel(canvasArea(), { deltaY: 100, shiftKey: true });
    expect(cameraOnScreen()).toMatchObject({ x: 100, y: 0 });
  });

  test('捏合（浏览器报成按着 ⌃ 的滚轮）以指针为中心缩放：指针下的那一点不漂，卡里的内容不自己缩放', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    const textArea = cardLocator(cardId).getByRole('textbox').element();
    const event = zoomInWheelAtAnchor(textArea, { ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expectZoomedInAroundAnchor();
  });

  test('⌘ + 滚轮以指针为中心缩放（需求 0217）：指针在选中的卡的内容上也是缩放画布，内容不滚', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    const textArea = await fillNoteWithLines(cardId);
    await userEvent.click(textArea);
    const scrolledBefore = textArea.scrollTop;
    await waitForNextWheelGesture();
    const event = zoomInWheelAtAnchor(textArea, { metaKey: true });
    expect(event.defaultPrevented).toBe(true);
    expectZoomedInAroundAnchor();
    expect(textArea.scrollTop).toBe(scrolledBefore);
  });

  test.each([
    ['捏合', { ctrlKey: true }],
    ['⌘ + 滚轮', { metaKey: true }],
  ])(
    '临时放大着一张卡时 %s：先还原（跟 Esc 同一条路），这一下接着以指针为中心缩放画布（需求 0217）',
    async (_key, modifier) => {
      const { runtime } = await renderWorkbench();
      const cardId = await placeCard(runtime, SMALL_CARD);
      await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId });
      await expect.poll(() => cardElement(cardId).getAttribute('data-maximized')).toBe('true');
      const textArea = cardLocator(cardId).getByRole('textbox').element();
      const event = zoomInWheelAtAnchor(textArea, modifier);
      expect(event.defaultPrevented).toBe(true);
      await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
      expectZoomedInAroundAnchor();
    },
  );

  test('镜头停下后记进画布模型；切到别的画布再切回来，镜头还在原处', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    fireWheel(canvasArea(), { deltaX: 200, deltaY: 50 });
    await expect
      .poll(() => activeCanvasOf(runtime).getState().camera)
      .toMatchObject({ x: 200, y: 50 });
    await runtime.canvasList.dispatch('createCanvas', { name: '设计', icon: 'palette' });
    // 这里没有插件：切回来的空画布正中写「还没有装插件」（需求 0260）
    await expect.element(page.getByText('还没有装插件')).toBeVisible();
    expect(cameraOnScreen()).toMatchObject({ x: 0, y: 0 });
    // 从浮岛的画布列表切回去（需求 0196）
    await userEvent.click(page.getByRole('button', { name: '画布列表' }));
    await userEvent.click(
      page.getByRole('dialog', { name: '画布列表' }).getByRole('button', { name: '画布 1' }),
    );
    await expect.poll(() => cards.elements()).toHaveLength(1);
    expect(cameraOnScreen()).toMatchObject({ x: 200, y: 50 });
  });
});

describe('只画眼前的卡（需求 0186）', () => {
  test('视口外的卡的页签模型暂停、不挂视图；镜头挪过去以后恢复，离开视口的卡暂停、先藏着（需求 0193）', async () => {
    const { runtime } = await renderWorkbench();
    const near = await placeCard(runtime, SMALL_CARD);
    const far = await placeCard(runtime, { x: 3000, y: 2000, w: 200, h: 200 });
    const nearTab = cardStateOf(runtime, near).activeTabId;
    const farTab = cardStateOf(runtime, far).activeTabId;
    await expect.poll(() => isTabActive(runtime, nearTab)).toBe(true);
    expect(isTabActive(runtime, farTab)).toBe(false);
    expect(isDrawn(far)).toBe(false);
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 2800, y: 1900, zoom: 1 } });
    await expect.poll(() => isTabActive(runtime, farTab)).toBe(true);
    expect(isTabActive(runtime, nearTab)).toBe(false);
    await expect.element(cardLocator(far).getByRole('textbox')).toBeInTheDocument();
    expect(isParked(near)).toBe(true);
    expect(isParked(far)).toBe(false);
  });

  test('缩放中途不挂新卡，停下 120 毫秒才挂；只平移时下一帧就挂（需求 0193）', async () => {
    const { runtime } = await renderWorkbench();
    const area = canvasArea().getBoundingClientRect();
    // 100% 时在外扩的那一圈外面，缩到 50% 就到眼前了
    const outside = await placeCard(runtime, { x: area.width * 1.6, y: 20, w: 100, h: 100 });
    expect(isDrawn(outside)).toBe(false);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const canvas = activeCanvasOf(runtime);
      await canvas.dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 0.5 } });
      await nextFrame();
      await nextFrame();
      expect(isDrawn(outside)).toBe(false);
      vi.advanceTimersByTime(SETTLE_AFTER_ZOOM_MS);
      expect(await framesUntil(() => isDrawn(outside))).toBe(true);

      const second = await placeCard(runtime, { x: area.width * 4, y: 20, w: 100, h: 100 });
      expect(isDrawn(second)).toBe(false);
      await canvas.dispatch('setCamera', { camera: { x: area.width * 3, y: 0, zoom: 0.5 } });
      expect(await framesUntil(() => isDrawn(second))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test('缩放到一半时卡片变了：变了的卡照常画，可挂哪些卡还是等缩放停下才结算，到点以后新进眼前的卡一帧挂一张（需求 0193）', async () => {
    const { runtime } = await renderWorkbench();
    const area = canvasArea().getBoundingClientRect();
    const near = await placeCard(runtime, SMALL_CARD);
    // 100% 时都在外扩的那一圈外面，缩到 50% 就都到眼前了
    const far: CardId[] = [];
    for (let index = 0; index < 4; index += 1) {
      far.push(
        await placeCard(runtime, { x: area.width * 1.6 + index * 120, y: 20, w: 100, h: 100 }),
      );
    }
    expect(far.filter(isDrawn)).toEqual([]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const canvas = activeCanvasOf(runtime);
      await canvas.dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 0.5 } });
      // 还在等缩放停下：这时挪一下眼前那张卡，画布的卡片变了
      const moved = { ...SMALL_CARD, x: SMALL_CARD.x + 40 };
      await canvas.dispatch('moveCard', { cardId: near, rect: moved });
      const movedX = `${String(moved.x)}px`;
      expect(await framesUntil(() => cardElement(near).style.transform.includes(movedX))).toBe(
        true,
      );
      // 等了好多帧，缩放结算还没到点：远处的卡一张都不挂
      await framesUntil(() => false);
      expect(far.filter(isDrawn)).toEqual([]);
      vi.advanceTimersByTime(SETTLE_AFTER_ZOOM_MS);
      expect(await framesUntil(() => far.some(isDrawn))).toBe(true);
      expect(far.filter(isDrawn).length).toBeLessThanOrEqual(1);
      expect(await framesUntil(() => far.every(isDrawn))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test('离开眼前的卡先藏着、内容还在，回来马上画；藏够 30 秒才卸掉（需求 0193）', async () => {
    const { runtime } = await renderWorkbench();
    const near = await placeCard(runtime, SMALL_CARD);
    const textbox = cardLocator(near).getByRole('textbox');
    await userEvent.fill(textbox, '还在');
    // 只假装 setTimeout 和时钟：React 的调度、帧回调照常
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const canvas = activeCanvasOf(runtime);
      await canvas.dispatch('setCamera', { camera: { x: 5000, y: 5000, zoom: 1 } });
      expect(await framesUntil(() => isParked(near))).toBe(true);
      await canvas.dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 1 } });
      expect(await framesUntil(() => !isParked(near))).toBe(true);
      expect(textbox.element()).toHaveValue('还在');

      await canvas.dispatch('setCamera', { camera: { x: 5000, y: 5000, zoom: 1 } });
      expect(await framesUntil(() => isParked(near))).toBe(true);
      vi.advanceTimersByTime(PARK_MS - 1);
      await nextFrame();
      expect(isParked(near)).toBe(true);
      vi.advanceTimersByTime(1);
      expect(await framesUntil(() => !isDrawn(near))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test('视口四周外扩 1/4 屏里的卡先画好（框和内容），再远的不画', async () => {
    const { runtime } = await renderWorkbench();
    const area = canvasArea().getBoundingClientRect();
    const justRight = await placeCard(runtime, { x: area.width + 50, y: 20, w: 100, h: 100 });
    const farRight = await placeCard(runtime, { x: area.width * 2, y: 20, w: 100, h: 100 });
    expect(isDrawn(justRight)).toBe(true);
    expect(isDrawn(farRight)).toBe(false);
  });
});

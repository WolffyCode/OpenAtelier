import '@openatelier/ui/theme.css';
import { rectsOverlap, type WorkbenchRuntime } from '@openatelier/client-core';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  activeCanvasOf,
  cameraOnScreen,
  canvasArea,
  cardElement,
  cardRectOf,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';

const BOTTOM = { x: 40, y: 40, w: 300, h: 200 };
// 叠在 BOTTOM 右下：往右挪最近
const TOP = { x: 300, y: 80, w: 300, h: 200 };
const FAR = { x: 3000, y: 1500, w: 300, h: 200 };
const THIRD = { x: 1200, y: 900, w: 300, h: 200 };
// 整理完用户亲手把卡挪到这儿（不是整理前、也不是整理后的位置）
const MOVED_BY_HAND_X = 777;
const newCardMenu = page.getByRole('menu', { name: '新增卡片' });
const zoomMenu = page.getByRole('menu', { name: '缩放' });
const zoomButton = page
  .getByRole('toolbar', { name: '浮岛' })
  .getByRole('button', { name: /^\d+%$/u });
const stackedButton = page.getByRole('button', { name: /张叠着$/u });
const undoButton = page.getByRole('status').getByRole('button', { name: '撤销' });

function isAnyStacked(runtime: WorkbenchRuntime): boolean {
  const rects = activeCanvasOf(runtime)
    .getState()
    .cards.map((card) => card.rect);
  return rects.some((rect, index) =>
    rects.slice(index + 1).some((other) => rectsOverlap(rect, other)),
  );
}

/** 一帧一帧地等到 `isDone`（假了 setTimeout 时 expect.poll 等不了），最多等 `maxFrames` 帧。 */
async function waitFrames(isDone: () => boolean, maxFrames = 120): Promise<void> {
  for (let frame = 0; frame < maxFrames && !isDone(); frame += 1) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
  }
  expect(isDone()).toBe(true);
}

/** 缩放菜单里整理那三项各自点不点得了。 */
function disabledOf(): (string | null)[] {
  return ['解开叠住的卡', '排成一行', '排成网格'].map((label) =>
    zoomMenu.getByRole('menuitem', { name: label }).element().getAttribute('aria-disabled'),
  );
}

/** 右键画布区左上角往里一点的空白处，挑菜单里的一项。 */
async function pickFromBlankMenu(label: string): Promise<void> {
  await userEvent.click(canvasArea(), { button: 'right', position: { x: 8, y: 8 } });
  await expect.element(newCardMenu).toBeInTheDocument();
  await userEvent.click(newCardMenu.getByRole('menuitem', { name: label }));
}

describe('一键整理（需求 0194）', () => {
  test('右键空白处「解开叠住的卡」：上面那张往最近的方向挪开、滑过去，下面那张不动；提示「撤销」滑回原处', async () => {
    const { runtime } = await renderWorkbench();
    const bottom = await placeCard(runtime, BOTTOM);
    const top = await placeCard(runtime, TOP);
    await pickFromBlankMenu('解开叠住的卡');
    await expect.poll(() => isAnyStacked(runtime)).toBe(false);
    expect(cardRectOf(runtime, bottom)).toEqual(BOTTOM);
    expect(cardRectOf(runtime, top)).toEqual({ ...TOP, x: BOTTOM.x + BOTTOM.w + 12 });
    // 挪的那张滑过去（只动 transform），没挪的不带过渡
    expect(cardElement(top).style.transition).toContain('transform 420ms');
    expect(cardElement(bottom).style.transition).toBe('');
    await expect.poll(() => cardElement(top).style.transition).toBe('');
    await expect.element(page.getByRole('status')).toHaveTextContent('解开了 1 张叠住的卡撤销');

    await userEvent.click(undoButton);
    await expect.poll(() => cardRectOf(runtime, top)).toEqual(TOP);
    await expect.element(undoButton).not.toBeInTheDocument();
  });

  test('排完的提示留 6 秒：差一点还在，到了就撤（设计第 3.6 节）', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, BOTTOM);
    await placeCard(runtime, TOP);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    // 假了 setTimeout 时 userEvent 等不了：直接在按钮上发一次点击
    stackedButton.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitFrames(() => undoButton.elements().length === 1);
    vi.advanceTimersByTime(5900);
    await waitFrames(() => true);
    expect(undoButton.elements()).toHaveLength(1);
    vi.advanceTimersByTime(200);
    await waitFrames(() => undoButton.elements().length === 0);
  });

  test('浮岛上点「2 张叠着」就是解开叠住的卡；解开了那一项就不在了', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, BOTTOM);
    await placeCard(runtime, TOP);
    await userEvent.click(stackedButton);
    await expect.poll(() => isAnyStacked(runtime)).toBe(false);
    await expect.element(stackedButton).not.toBeInTheDocument();
  });

  test('缩放菜单「排成一行」：按位置从左到右排、顶对齐、间距 12，大小不变；排完看全部', async () => {
    const { runtime } = await renderWorkbench();
    const far = await placeCard(runtime, FAR);
    const near = await placeCard(runtime, BOTTOM);
    await userEvent.click(zoomButton);
    await userEvent.click(zoomMenu.getByRole('menuitem', { name: '排成一行' }));
    await expect
      .poll(() => cardRectOf(runtime, far))
      .toEqual({ ...FAR, x: BOTTOM.x + BOTTOM.w + 12, y: BOTTOM.y });
    expect(cardRectOf(runtime, near)).toEqual(BOTTOM);
    // 看全部：两张都在眼前，一张卡宽、一张卡高都放得下，还是 100%
    await expect.poll(() => cameraOnScreen().x, { timeout: 2000 }).not.toBe(0);
    expect(cameraOnScreen().zoom).toBe(1);
  });

  test('「排成网格」以后撤销：期间关掉的卡跳过，其余滑回原处', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, BOTTOM);
    const second = await placeCard(runtime, FAR);
    const third = await placeCard(runtime, THIRD);
    await pickFromBlankMenu('排成网格');
    await expect.poll(() => cardRectOf(runtime, second)).not.toEqual(FAR);
    await activeCanvasOf(runtime).dispatch('closeCard', { cardId: third });
    await userEvent.click(undoButton);
    await expect.poll(() => cardRectOf(runtime, second)).toEqual(FAR);
    expect(cardRectOf(runtime, first)).toEqual(BOTTOM);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
  });

  test('「排成网格」以后用户又亲手挪了一张，再撤销：那张留在用户挪到的地方，其余滑回原处', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, BOTTOM);
    const second = await placeCard(runtime, FAR);
    const third = await placeCard(runtime, THIRD);
    await pickFromBlankMenu('排成网格');
    await expect.poll(() => cardRectOf(runtime, third)).not.toEqual(THIRD);
    const movedByHand = { ...cardRectOf(runtime, third), x: MOVED_BY_HAND_X };
    await activeCanvasOf(runtime).dispatch('moveCard', { cardId: third, rect: movedByHand });
    await userEvent.click(undoButton);
    await expect.poll(() => cardRectOf(runtime, second)).toEqual(FAR);
    expect(cardRectOf(runtime, third)).toEqual(movedByHand);
  });

  test('没东西可排的点不了：只有一张卡时一行、网格都不行；放大着一张卡时三种都不行', async () => {
    const { runtime } = await renderWorkbench();
    const only = await placeCard(runtime, BOTTOM);
    await userEvent.click(zoomButton);
    expect(disabledOf()).toEqual(['true', 'true', 'true']);
    await userEvent.keyboard('{Escape}');
    await placeCard(runtime, TOP);
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId: only });
    await userEvent.click(zoomButton);
    expect(disabledOf()).toEqual(['true', 'true', 'true']);
    await userEvent.keyboard('{Escape}');
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId: null });
    await userEvent.click(zoomButton);
    expect(disabledOf()).toEqual(['false', 'false', 'false']);
  });
});

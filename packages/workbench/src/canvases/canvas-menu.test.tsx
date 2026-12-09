import '@openatelier/ui/theme.css';
import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { activeCanvasIdOf, createCardOfType, testNote } from '../testing.tsx';
import {
  activeCanvasNameOf,
  addCanvas,
  canvasList,
  canvasNamesOf,
  canvasRow,
  canvasRowElement,
  islandCanvasButton,
  openCanvasList,
  renderCanvases,
} from './canvases-testing.tsx';

const deleteItem = page.getByRole('menuitem', { name: /^删除画布/ });
const toast = page.getByRole('status');
// 切画布时画布那一层也会出一个读屏用的 status（联动的到达提示），提示上的按钮直接按名字找
const undoButton = page.getByRole('button', { name: '撤销' });
const MORE_LABEL = '改名、换图标、删除';
// 删画布后「撤销」能点多久（设计第 10.5 节第 10 条）
const UNDO_MS = 10_000;

async function putNoteCards(
  runtime: WorkbenchRuntime,
  canvasId: CanvasId,
  count: number,
): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await createCardOfType(runtime, { canvasId, cardTypeId: testNote.cardType.id });
  }
}

/** 第一张画布上放几张卡，再加一张空的「设计」，然后切回第一张。 */
async function firstCanvasWithCards(runtime: WorkbenchRuntime, count: number): Promise<CanvasId> {
  const firstCanvasId = activeCanvasIdOf(runtime);
  await putNoteCards(runtime, firstCanvasId, count);
  await addCanvas(runtime, { name: '设计' });
  await runtime.canvasList.dispatch('activateCanvas', { canvasId: firstCanvasId });
  return firstCanvasId;
}

const SEPARATOR = '———';

/** 菜单从上到下每一行的文字；分隔线没有文字，记成 {@link SEPARATOR}。 */
function menuRowsOf(menu: Element): string[] {
  return [...menu.children].map((row) => {
    const rowText = row.textContent ?? '';
    return rowText === '' ? SEPARATOR : rowText;
  });
}

/** 打开画布列表，右键那一行。 */
async function openCanvasMenu(canvasName: string): Promise<void> {
  await openCanvasList();
  await userEvent.click(canvasRow(canvasName), { button: 'right' });
  await expect.element(page.getByRole('menu')).toBeInTheDocument();
}

describe('画布列表一行的菜单（需求 0196）', () => {
  test('右键一行：重命名…、换图标…、分隔线、红字的删除画布；那一行描一圈线，列表还开着', async () => {
    const runtime = await renderCanvases();
    await addCanvas(runtime, { name: '设计' });
    await openCanvasMenu('设计');
    const menu = page.getByRole('menu', { name: '画布「设计」' });
    expect(menuRowsOf(menu.element())).toEqual(['重命名…', '换图标…', SEPARATOR, '删除画布空画布']);
    await expect.element(deleteItem).toHaveAttribute('data-danger', 'true');
    expect(canvasRowElement('设计').getAttribute('data-menu-target')).toBe('true');
    await expect.element(canvasList).toBeVisible();
  });

  test('点行尾的「⋯」出同一个菜单，「⋯」描一圈线', async () => {
    const runtime = await renderCanvases();
    await addCanvas(runtime, { name: '设计' });
    await openCanvasList();
    await userEvent.hover(canvasRow('设计'));
    // 悬停那一行，它的「⋯」才出来
    const more = canvasList.getByRole('button', { name: MORE_LABEL });
    await userEvent.click(more);
    const menu = page.getByRole('menu', { name: '画布「设计」' });
    await expect.element(menu).toBeVisible();
    expect(more.element().getAttribute('data-menu-target')).toBe('true');
  });

  test('画布上有卡片时，「删除画布」旁边写着有几张卡，没有「…」（不再弹确认）', async () => {
    const runtime = await renderCanvases();
    await firstCanvasWithCards(runtime, 2);
    await openCanvasMenu('画布 1');
    await expect.element(deleteItem).toMatchTextContent(/^删除画布2 张卡$/);
  });
});

describe('删除画布：不弹确认，10 秒内能撤销（需求 0196）', () => {
  test('有卡片的当前画布直接删、切到它后面那张；底部提示写着删了几张卡，点「撤销」放回原处、切回去，卡都在', async () => {
    const runtime = await renderCanvases();
    const firstCanvasId = await firstCanvasWithCards(runtime, 2);
    await openCanvasMenu('画布 1');
    await userEvent.click(deleteItem);
    expect(page.getByRole('alertdialog').elements()).toHaveLength(0);
    await expect.element(page.getByText('删除了画布「画布 1」和上面 2 张卡')).toBeVisible();
    expect(canvasNamesOf(runtime)).toEqual(['设计']);
    expect(activeCanvasNameOf(runtime)).toBe('设计');
    await userEvent.click(undoButton);
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['画布 1', '设计']);
    expect(activeCanvasIdOf(runtime)).toBe(firstCanvasId);
    await expect.poll(() => runtime.canvas(firstCanvasId)?.getState().cards).toHaveLength(2);
    await expect.element(undoButton).not.toBeInTheDocument();
    await expect.element(islandCanvasButton).toHaveTextContent('画布 1');
  });

  test('空画布的提示只写名字；提示留 10 秒，「撤销」能点这么久', async () => {
    const runtime = await renderCanvases();
    await addCanvas(runtime, { name: '设计' });
    await openCanvasMenu('设计');
    const timers = vi.spyOn(window, 'setTimeout');
    await userEvent.click(deleteItem);
    await expect.element(toast).toHaveTextContent('删除了画布「设计」撤销');
    expect(timers.mock.calls.map(([, delay]) => delay)).toContain(UNDO_MS);
    expect(canvasNamesOf(runtime)).toEqual(['画布 1']);
  });

  test('撤销期一过，存储那边就丢掉删掉的那一份', async () => {
    const runtime = await renderCanvases();
    const canvasId = await addCanvas(runtime, { name: '设计' });
    await openCanvasMenu('设计');
    const timers = vi.spyOn(window, 'setTimeout');
    await userEvent.click(deleteItem);
    await expect.element(toast).toHaveTextContent('删除了画布「设计」撤销');
    expect(runtime.persistence.canRestoreDeletedCanvas(canvasId)).toBe(true);
    const undoPeriodEnds = timers.mock.calls.filter(([, delay]) => delay === UNDO_MS);
    undoPeriodEnds.forEach(([callback]) => {
      if (typeof callback === 'function') {
        callback();
      }
    });
    expect(runtime.persistence.canRestoreDeletedCanvas(canvasId)).toBe(false);
  });

  test('还没到期但存储那边已经没了（别的页面接管了编辑）：点「撤销」只说撤销不了，不放回一张空画布', async () => {
    const runtime = await renderCanvases();
    const canvasId = await addCanvas(runtime, { name: '设计' });
    await openCanvasMenu('设计');
    await userEvent.click(deleteItem);
    await expect.element(undoButton).toBeVisible();
    runtime.persistence.releaseDeletedCanvas(canvasId);
    await userEvent.click(undoButton);
    await expect
      .element(page.getByText('撤销不了了：存储已经换成别的页面写的那一份'))
      .toBeVisible();
    expect(canvasNamesOf(runtime)).toEqual(['画布 1']);
  });

  test('只剩一张画布时也能删；删掉后浮岛写「没有画布」，撤销就回来', async () => {
    const runtime = await renderCanvases();
    await openCanvasMenu('画布 1');
    await userEvent.click(deleteItem);
    await expect.element(islandCanvasButton).toHaveTextContent('没有画布');
    expect(runtime.canvasList.getState()).toEqual({ canvases: [], activeCanvasId: null });
    await userEvent.click(undoButton);
    await expect.element(islandCanvasButton).toHaveTextContent('画布 1');
  });

  test('删除失败时在底部提示原因，画布还在', async () => {
    const runtime = await renderCanvases();
    await addCanvas(runtime, { name: '设计' });
    await openCanvasMenu('设计');
    vi.spyOn(runtime.canvasList, 'dispatch').mockRejectedValueOnce(new Error('删不掉'));
    await userEvent.click(deleteItem);
    await expect.element(toast).toHaveTextContent('操作没成功：删不掉');
    expect(canvasNamesOf(runtime)).toEqual(['画布 1', '设计']);
  });
});

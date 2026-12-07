import '@openatelier/ui/theme.css';
import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { activeCanvasIdOf, createCardOfType, testNote } from '../testing.tsx';
import {
  activeCanvasNameOf,
  addCanvas,
  canvasNamesOf,
  railButton,
  renderRail,
} from './rail-testing.tsx';

const deleteItem = page.getByRole('menuitem', { name: /^删除画布/ });
const toast = page.getByRole('status');

async function putNoteCards(
  runtime: WorkbenchRuntime,
  canvasId: CanvasId,
  count: number,
): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await createCardOfType(runtime, {
      canvasId,
      cardTypeId: testNote.cardType.id,
      viewCol: 0,
    });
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
  const rows = [...menu.children];
  return rows.map((row) => {
    const rowText = row.textContent ?? '';
    return rowText === '' ? SEPARATOR : rowText;
  });
}

async function openCanvasMenu(canvasName: string): Promise<void> {
  await userEvent.click(railButton(canvasName), { button: 'right' });
  await expect.element(page.getByRole('menu')).toBeInTheDocument();
}

describe('画布的右键菜单', () => {
  test('右键画布图标：重命名…、换图标…、分隔线、红字的删除画布；图标描一圈线（需求 0075）', async () => {
    const runtime = await renderRail();
    await addCanvas(runtime, { name: '设计' });
    await openCanvasMenu('设计');
    const menu = page.getByRole('menu', { name: '画布「设计」' });
    await expect.element(menu).toBeInTheDocument();
    expect(menuRowsOf(menu.element())).toEqual(['重命名…', '换图标…', SEPARATOR, '删除画布空画布']);
    await expect.element(deleteItem).toHaveAttribute('data-danger', 'true');
    expect(railButton('设计').element().getAttribute('data-menu-target')).toBe('true');
  });

  test('只剩一张画布时「删除画布」照样能点；删掉后图标栏只剩「+」和设置', async () => {
    const runtime = await renderRail();
    await openCanvasMenu('画布 1');
    await expect.element(deleteItem).toBeEnabled();
    await userEvent.click(deleteItem);
    await expect.element(toast).toHaveTextContent('已删除画布「画布 1」');
    expect(runtime.canvasList.getState()).toEqual({ canvases: [], activeCanvasId: null });
    const buttons = page.getByRole('navigation').getByRole('button').elements();
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      '新建画布',
      '设置',
    ]);
  });

  test('画布上有卡片时，「删除画布」旁边写着有几张卡', async () => {
    const runtime = await renderRail();
    await firstCanvasWithCards(runtime, 2);
    await openCanvasMenu('画布 1');
    await expect.element(deleteItem).toMatchTextContent(/^删除画布…2 张卡$/);
  });
});

describe('删除画布', () => {
  test('没有卡片的画布不用确认，直接删掉并提示', async () => {
    const runtime = await renderRail();
    await addCanvas(runtime, { name: '设计' });
    await openCanvasMenu('设计');
    await userEvent.click(deleteItem);
    await expect.element(toast).toHaveTextContent('已删除画布「设计」');
    expect(canvasNamesOf(runtime)).toEqual(['画布 1']);
    expect(page.getByRole('alertdialog').elements()).toHaveLength(0);
    await expect.element(railButton('设计')).not.toBeInTheDocument();
  });

  test('有卡片的当前画布先弹危险样式的确认框；确认后删掉、切到它后面那张，并提示', async () => {
    const runtime = await renderRail();
    await firstCanvasWithCards(runtime, 1);
    expect(activeCanvasNameOf(runtime)).toBe('画布 1');
    await openCanvasMenu('画布 1');
    await userEvent.click(deleteItem);
    const dialog = page.getByRole('alertdialog', { name: '删除画布「画布 1」？' });
    await expect.element(dialog).toMatchTextContent('画布上的 1 张卡会一起删掉。');
    const confirmDelete = dialog.getByRole('button', { name: '删除' });
    expect(getComputedStyle(confirmDelete.element()).backgroundColor).toBe('rgb(180, 65, 58)');
    await userEvent.click(confirmDelete);
    await expect.element(toast).toHaveTextContent('已删除画布「画布 1」');
    expect(canvasNamesOf(runtime)).toEqual(['设计']);
    expect(activeCanvasNameOf(runtime)).toBe('设计');
    await expect.element(railButton('设计')).toHaveAttribute('aria-current', 'true');
  });

  test('确认框里点取消：画布和卡片都还在', async () => {
    const runtime = await renderRail();
    const firstCanvasId = await firstCanvasWithCards(runtime, 1);
    await openCanvasMenu('画布 1');
    await userEvent.click(deleteItem);
    await userEvent.click(page.getByRole('alertdialog').getByRole('button', { name: '取消' }));
    await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument();
    expect(canvasNamesOf(runtime)).toEqual(['画布 1', '设计']);
    expect(runtime.canvas(firstCanvasId)?.getState().cards).toHaveLength(1);
  });

  test('删除失败时在底部提示原因，画布还在', async () => {
    const runtime = await renderRail();
    await addCanvas(runtime, { name: '设计' });
    vi.spyOn(runtime.canvasList, 'dispatch').mockRejectedValueOnce(new Error('删不掉'));
    await openCanvasMenu('设计');
    await userEvent.click(deleteItem);
    await expect.element(toast).toHaveTextContent('操作没成功：删不掉');
    expect(canvasNamesOf(runtime)).toEqual(['画布 1', '设计']);
  });
});

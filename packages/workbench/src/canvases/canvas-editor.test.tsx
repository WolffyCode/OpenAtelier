import { createCanvasId } from '@openatelier/client-core';
import { hasIcon } from '@openatelier/ui';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CANVAS_ICONS, unusedCanvasIcon } from './canvas-icons.ts';
import {
  activeCanvasNameOf,
  addCanvas,
  canvasList,
  canvasNamesOf,
  canvasRow,
  island,
  islandCanvasButton,
  openCanvasList,
  renderCanvases,
  settled,
} from './canvases-testing.tsx';

const ICON_ROWS = 2;
const ICONS_PER_ROW = 8;
// 第一版画布库里有、甲的 16 个里没有的图标
const OLD_ICON = 'layout-dashboard';
const nameBox = page.getByRole('textbox', { name: '名字' });
const confirmButton = page.getByRole('button', { name: '确定', exact: true });
const newCanvasButton = canvasList.getByRole('button', { name: '新建画布' });

function newCanvasPanel() {
  return page.getByRole('dialog', { name: '新建画布' });
}

function editPanel() {
  return page.getByRole('dialog', { name: '画布名字和图标' });
}

function iconChoice(icon: string) {
  return page.getByRole('radio', { name: icon, exact: true });
}

/** 打开画布列表，右键那一行，选改名或换图标。 */
async function openEditPanelFor(canvasName: string, item: '重命名…' | '换图标…'): Promise<void> {
  await openCanvasList();
  await userEvent.click(canvasRow(canvasName), { button: 'right' });
  await userEvent.click(page.getByRole('menuitem', { name: item }));
  await expect.element(editPanel()).toBeInTheDocument();
}

/** 在画布列表底下点「新建画布」，等起名的面板出来。 */
async function startNewCanvas(): Promise<void> {
  await openCanvasList();
  await userEvent.click(newCanvasButton);
  await expect.element(newCanvasPanel()).toBeInTheDocument();
  await settled(newCanvasPanel().element());
}

describe('新建画布（需求 0196）', () => {
  test('点画布列表底下的「新建画布」：马上建「画布 2」并切过去，列表换成起名的面板，从浮岛那边弹出；名字框空着、有焦点、占位写着「画布 2」，图标是第一个没被用过的', async () => {
    const runtime = await renderCanvases();
    await startNewCanvas();
    expect(canvasNamesOf(runtime)).toEqual(['画布 1', '画布 2']);
    expect(activeCanvasNameOf(runtime)).toBe('画布 2');
    // 第一张画布用的是库里第一个
    expect(runtime.canvasList.getState().canvases[1]?.icon).toBe(CANVAS_ICONS[1]);
    await expect.element(canvasList).not.toBeInTheDocument();
    await expect.element(nameBox).toHaveValue('');
    await expect.element(nameBox).toHaveFocus();
    await expect.element(nameBox).toHaveAttribute('placeholder', '画布 2');
    await expect.element(iconChoice(CANVAS_ICONS[1])).toHaveAttribute('aria-checked', 'true');
    expect(page.getByRole('radio').elements()).toHaveLength(CANVAS_ICONS.length);
    const panelBox = newCanvasPanel().element().getBoundingClientRect();
    expect(panelBox.bottom).toBeLessThan(island.element().getBoundingClientRect().top);
  });

  test('名字留空直接回车：就叫「画布 2」，面板关掉，一条改名命令都不发', async () => {
    const runtime = await renderCanvases();
    await startNewCanvas();
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await userEvent.keyboard('{Enter}');
    await expect.element(newCanvasPanel()).not.toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
    await expect.element(islandCanvasButton).toHaveTextContent('画布 2');
  });

  test('填了名字、选了图标再点确定：用填的名字和选的图标，名字两头的空格去掉', async () => {
    const runtime = await renderCanvases();
    await startNewCanvas();
    await userEvent.fill(nameBox, '  接口调试  ');
    await userEvent.click(iconChoice('rocket'));
    await expect.element(iconChoice('rocket')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(confirmButton);
    await expect.element(islandCanvasButton).toHaveTextContent('接口调试');
    expect(runtime.canvasList.getState().canvases.at(-1)).toMatchObject({
      name: '接口调试',
      icon: 'rocket',
    });
  });

  test.each([
    ['按 Esc', () => userEvent.keyboard('{Escape}')],
    ['点面板外面', () => userEvent.click(islandCanvasButton)],
    ['点「取消」', () => userEvent.click(page.getByRole('button', { name: '取消' }))],
  ])('%s：面板关掉，新画布还叫「画布 2」', async (_way, cancel) => {
    const runtime = await renderCanvases();
    await startNewCanvas();
    await userEvent.fill(nameBox, '不要了');
    await cancel();
    await expect.element(newCanvasPanel()).not.toBeInTheDocument();
    expect(canvasNamesOf(runtime)).toEqual(['画布 1', '画布 2']);
  });

  test('新建失败时在底部提示原因，不弹面板', async () => {
    const runtime = await renderCanvases();
    await openCanvasList();
    vi.spyOn(runtime.canvasList, 'dispatch').mockRejectedValueOnce(new Error('存不下'));
    await userEvent.click(newCanvasButton);
    await expect.element(page.getByRole('status')).toHaveTextContent('操作没成功：存不下');
    expect(canvasNamesOf(runtime)).toEqual(['画布 1']);
    expect(newCanvasPanel().elements()).toEqual([]);
  });
});

describe('改名和换图标（需求 0196：从画布列表那一行的菜单打开）', () => {
  test('右键「改名」打开「画布名字和图标」面板，预填现在的名字和图标；只改名字时只发 renameCanvas', async () => {
    const runtime = await renderCanvases();
    const canvasId = await addCanvas(runtime, { name: '设计', icon: 'database' });
    await openEditPanelFor('设计', '重命名…');
    await expect.element(nameBox).toHaveValue('设计');
    await expect.element(nameBox).toHaveFocus();
    await expect.element(iconChoice('database')).toHaveAttribute('aria-checked', 'true');
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await userEvent.fill(nameBox, '视觉设计');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['画布 1', '视觉设计']);
    expect(dispatch.mock.calls).toEqual([['renameCanvas', { canvasId, name: '视觉设计' }]]);
    expect(runtime.canvasList.getState().canvases[1]).toMatchObject({ icon: 'database' });
    await expect.element(editPanel()).not.toBeInTheDocument();
  });

  test('右键「换图标」打开同一个面板；只换图标时只发 setCanvasIcon', async () => {
    const runtime = await renderCanvases();
    const firstCanvasId = runtime.canvasList.getState().activeCanvasId;
    await openEditPanelFor('画布 1', '换图标…');
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await userEvent.click(iconChoice('bug'));
    await userEvent.click(confirmButton);
    await expect.poll(() => runtime.canvasList.getState().canvases[0]?.icon).toBe('bug');
    expect(dispatch.mock.calls).toEqual([
      ['setCanvasIcon', { canvasId: firstCanvasId, icon: 'bug' }],
    ]);
    expect(canvasNamesOf(runtime)).toEqual(['画布 1']);
  });

  test('名字和图标都没改就确定：一条命令都不发', async () => {
    const runtime = await renderCanvases();
    await openEditPanelFor('画布 1', '重命名…');
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await userEvent.click(confirmButton);
    await expect.element(editPanel()).not.toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
  });

  test('改名时把名字清空：用「画布 N」，N 是这张画布现在排第几个', async () => {
    const runtime = await renderCanvases();
    await addCanvas(runtime, { name: '设计' });
    await addCanvas(runtime, { name: '调试' });
    await openEditPanelFor('设计', '重命名…');
    await expect.element(nameBox).toHaveAttribute('placeholder', '画布 2');
    await userEvent.fill(nameBox, '   ');
    await userEvent.click(confirmButton);
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['画布 1', '画布 2', '调试']);
  });

  test('面板开着时这张画布被删掉了，面板跟着关掉', async () => {
    const runtime = await renderCanvases();
    const canvasId = await addCanvas(runtime, { name: '设计' });
    await openEditPanelFor('设计', '重命名…');
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId });
    await expect.element(editPanel()).not.toBeInTheDocument();
  });
});

describe('可选图标', () => {
  test('甲的画布图标库：2 行、每行 8 个，没有重复，每个都画得出来', () => {
    expect(CANVAS_ICONS).toHaveLength(ICON_ROWS * ICONS_PER_ROW);
    expect(new Set(CANVAS_ICONS).size).toBe(CANVAS_ICONS.length);
    expect(CANVAS_ICONS.filter((icon) => !hasIcon(icon))).toEqual([]);
  });

  test('有主页和 git 分支', () => {
    expect(CANVAS_ICONS).toEqual(expect.arrayContaining(['house', 'git-branch']));
  });

  test('旧画布存的图标不在库里（V40）：照样打开面板、一个都不选中，图标方块画默认图标，不报错；只改名字时旧图标还在', async () => {
    const runtime = await renderCanvases();
    await addCanvas(runtime, { name: '旧画布', icon: OLD_ICON });
    await openEditPanelFor('旧画布', '重命名…');
    const checked = page
      .getByRole('radio')
      .elements()
      .filter((radio) => {
        return radio.getAttribute('aria-checked') === 'true';
      });
    expect(checked).toEqual([]);
    expect(document.querySelector(`[data-missing-icon="${OLD_ICON}"]`)).not.toBeNull();
    // 只改名字：旧图标原样存回去，不被换成库里的第一个
    await userEvent.fill(nameBox, '旧画布改名');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => canvasNamesOf(runtime)).toContain('旧画布改名');
    const renamed = runtime.canvasList
      .getState()
      .canvases.find((canvas) => canvas.name === '旧画布改名');
    expect(renamed?.icon).toBe(OLD_ICON);
  });
});

describe('新画布默认的图标', () => {
  test('挑第一个还没被别的画布用过的图标', () => {
    const canvases = CANVAS_ICONS.slice(0, 3).map((icon) => ({
      id: createCanvasId(),
      name: icon,
      icon,
    }));
    expect(unusedCanvasIcon([])).toBe('code');
    expect(unusedCanvasIcon(canvases)).toBe(CANVAS_ICONS[3]);
  });

  test('图标都用过了就用第一个', () => {
    const canvases = CANVAS_ICONS.map((icon) => ({ id: createCanvasId(), name: icon, icon }));
    expect(unusedCanvasIcon(canvases)).toBe(CANVAS_ICONS[0]);
  });
});

import { createCanvasId } from '@openatelier/client-core';
import { hasIcon } from '@openatelier/ui';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CANVAS_ICONS, unusedCanvasIcon } from './canvas-icons.ts';
import { addCanvas, canvasNamesOf, railButton, renderRail } from './rail-testing.tsx';

const ICON_ROWS = 6;
const ICONS_PER_ROW = 8;
const nameBox = page.getByRole('textbox', { name: '名字' });
const confirmButton = page.getByRole('button', { name: '确定', exact: true });

function newCanvasPanel() {
  return page.getByRole('dialog', { name: '新建画布' });
}

function editPanel() {
  return page.getByRole('dialog', { name: '画布名字和图标' });
}

function iconChoice(icon: string) {
  return page.getByRole('radio', { name: icon, exact: true });
}

async function openEditPanelFor(canvasName: string, item: '重命名…' | '换图标…'): Promise<void> {
  await userEvent.click(railButton(canvasName), { button: 'right' });
  await userEvent.click(page.getByRole('menuitem', { name: item }));
  await expect.element(editPanel()).toBeInTheDocument();
}

describe('新建画布', () => {
  test('点「+」在按钮右边弹出面板：名字框是空的、有焦点、占位写着「画布 2」，默认选第一个没被用过的图标', async () => {
    await renderRail();
    await userEvent.click(railButton('新建画布'));
    const panel = newCanvasPanel();
    await expect.element(panel).toBeInTheDocument();
    await expect.element(nameBox).toHaveValue('');
    await expect.element(nameBox).toHaveFocus();
    await expect.element(nameBox).toHaveAttribute('placeholder', '画布 2');
    await expect.element(iconChoice('code')).toHaveAttribute('aria-checked', 'true');
    await expect.element(iconChoice('layout-dashboard')).toHaveAttribute('aria-checked', 'false');
    expect(page.getByRole('radio').elements()).toHaveLength(CANVAS_ICONS.length);
    await expect.element(railButton('新建画布')).toHaveAttribute('aria-expanded', 'true');
    const addBox = railButton('新建画布').element().getBoundingClientRect();
    const panelBox = panel.element().getBoundingClientRect();
    expect(panelBox.left).toBeGreaterThan(addBox.right);
    expect(panelBox.top).toBeCloseTo(addBox.top, 0);
  });

  test('名字留空直接回车：新建「画布 2」排在最后并切过去，面板关掉', async () => {
    const runtime = await renderRail();
    await userEvent.click(railButton('新建画布'));
    await expect.element(nameBox).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect.element(railButton('画布 2')).toHaveAttribute('aria-current', 'true');
    expect(canvasNamesOf(runtime)).toEqual(['画布 1', '画布 2']);
    expect(runtime.canvasList.getState().canvases[1]?.icon).toBe('code');
    await expect.element(newCanvasPanel()).not.toBeInTheDocument();
  });

  test('填了名字、选了图标再点确定：用填的名字和选的图标，名字两头的空格去掉', async () => {
    const runtime = await renderRail();
    await userEvent.click(railButton('新建画布'));
    await userEvent.fill(nameBox, '  接口调试  ');
    await userEvent.click(iconChoice('rocket'));
    await expect.element(iconChoice('rocket')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(confirmButton);
    await expect.element(railButton('接口调试')).toHaveAttribute('aria-current', 'true');
    expect(runtime.canvasList.getState().canvases.at(-1)).toMatchObject({
      name: '接口调试',
      icon: 'rocket',
    });
  });

  test.each([
    ['按 Esc', () => userEvent.keyboard('{Escape}')],
    ['点面板外面', () => userEvent.click(railButton('画布 1'))],
    ['点「取消」', () => userEvent.click(page.getByRole('button', { name: '取消' }))],
  ])('%s就取消：面板关掉，什么都不变', async (_way, cancel) => {
    const runtime = await renderRail();
    const stateBefore = runtime.canvasList.getState();
    await userEvent.click(railButton('新建画布'));
    await userEvent.fill(nameBox, '不要了');
    await cancel();
    await expect.element(newCanvasPanel()).not.toBeInTheDocument();
    expect(runtime.canvasList.getState()).toBe(stateBefore);
  });

  test('新建失败时在底部提示原因', async () => {
    const runtime = await renderRail();
    vi.spyOn(runtime.canvasList, 'dispatch').mockRejectedValueOnce(new Error('存不下'));
    await userEvent.click(railButton('新建画布'));
    await userEvent.click(confirmButton);
    await expect.element(page.getByRole('status')).toHaveTextContent('操作没成功：存不下');
    expect(canvasNamesOf(runtime)).toEqual(['画布 1']);
  });
});

describe('改名和换图标', () => {
  test('右键「改名」打开「画布名字和图标」面板，预填现在的名字和图标；只改名字时只发 renameCanvas', async () => {
    const runtime = await renderRail();
    const canvasId = await addCanvas(runtime, { name: '设计', icon: 'palette' });
    await openEditPanelFor('设计', '重命名…');
    await expect.element(nameBox).toHaveValue('设计');
    await expect.element(nameBox).toHaveFocus();
    await expect.element(iconChoice('palette')).toHaveAttribute('aria-checked', 'true');
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await userEvent.fill(nameBox, '视觉设计');
    await userEvent.keyboard('{Enter}');
    await expect.element(railButton('视觉设计')).toBeInTheDocument();
    expect(dispatch.mock.calls).toEqual([['renameCanvas', { canvasId, name: '视觉设计' }]]);
    expect(runtime.canvasList.getState().canvases[1]).toMatchObject({ icon: 'palette' });
    await expect.element(editPanel()).not.toBeInTheDocument();
  });

  test('右键「换图标」打开同一个面板；只换图标时只发 setCanvasIcon', async () => {
    const runtime = await renderRail();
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
    const runtime = await renderRail();
    await openEditPanelFor('画布 1', '重命名…');
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await userEvent.click(confirmButton);
    await expect.element(editPanel()).not.toBeInTheDocument();
    expect(dispatch).not.toHaveBeenCalled();
  });

  test('改名时把名字清空：用「画布 N」，N 是这张画布现在排第几个', async () => {
    const runtime = await renderRail();
    await addCanvas(runtime, { name: '设计' });
    await addCanvas(runtime, { name: '调试' });
    await openEditPanelFor('设计', '重命名…');
    await expect.element(nameBox).toHaveAttribute('placeholder', '画布 2');
    await userEvent.fill(nameBox, '   ');
    await userEvent.click(confirmButton);
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['画布 1', '画布 2', '调试']);
  });

  test('面板开着时这张画布被删掉了，面板跟着关掉', async () => {
    const runtime = await renderRail();
    const canvasId = await addCanvas(runtime, { name: '设计' });
    await openEditPanelFor('设计', '重命名…');
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId });
    await expect.element(editPanel()).not.toBeInTheDocument();
  });
});

describe('可选图标', () => {
  test('6 行、每行 8 个，没有重复，每个都画得出来', () => {
    expect(CANVAS_ICONS).toHaveLength(ICON_ROWS * ICONS_PER_ROW);
    expect(new Set(CANVAS_ICONS).size).toBe(CANVAS_ICONS.length);
    expect(CANVAS_ICONS.filter((icon) => !hasIcon(icon))).toEqual([]);
  });

  test('有主页和 git 常用的几个，没有虚线方框', () => {
    expect(CANVAS_ICONS).toEqual(
      expect.arrayContaining([
        'house',
        'git-branch',
        'git-commit-horizontal',
        'git-merge',
        'git-pull-request',
      ]),
    );
    expect(CANVAS_ICONS).not.toContain('square-dashed');
  });
});

describe('新画布默认的图标', () => {
  test('挑第一个还没被别的画布用过的图标', () => {
    const canvases = CANVAS_ICONS.slice(0, 3).map((icon) => ({
      id: createCanvasId(),
      name: icon,
      icon,
    }));
    expect(unusedCanvasIcon([])).toBe('layout-dashboard');
    expect(unusedCanvasIcon(canvases)).toBe(CANVAS_ICONS[3]);
  });

  test('图标都用过了就用第一个', () => {
    const canvases = CANVAS_ICONS.map((icon) => ({ id: createCanvasId(), name: icon, icon }));
    expect(unusedCanvasIcon(canvases)).toBe(CANVAS_ICONS[0]);
  });
});

import { Context as RootContext } from 'cordis';
import { describe, expect, test } from 'vitest';
import { canvasIdSchema } from '../ids.ts';
import { canvasListModel } from './canvas-list-model.ts';
import { createModelInstance } from './model-instance.ts';

const first = canvasIdSchema.parse('canvas_first');
const second = canvasIdSchema.parse('canvas_second');
const third = canvasIdSchema.parse('canvas_third');

function startList(canvasIds: readonly (typeof first)[], activeCanvasId: typeof first | null) {
  return createModelInstance({
    parent: new RootContext(),
    id: 'canvas-list',
    definition: canvasListModel,
    params: {
      canvases: canvasIds.map((id, index) => ({ id, name: `画布 ${index + 1}`, icon: 'square' })),
      activeCanvasId,
    },
  });
}

describe('画布列表模型', () => {
  test('新建画布排在最后并切过去', async () => {
    const list = await startList([first], first);
    const { canvasId } = await list.dispatch('createCanvas', { name: '新画布', icon: 'code' });
    const { canvases, activeCanvasId } = list.getState();
    expect(canvasId.startsWith('canvas_')).toBe(true);
    expect(canvases.map((canvas) => canvas.id)).toEqual([first, canvasId]);
    expect(canvases[1]).toMatchObject({ name: '新画布', icon: 'code' });
    expect(activeCanvasId).toBe(canvasId);
  });

  test('改名、换图标只改那一张', async () => {
    const list = await startList([first, second], first);
    await list.dispatch('renameCanvas', { canvasId: second, name: '调试' });
    await list.dispatch('setCanvasIcon', { canvasId: second, icon: 'bug' });
    expect(list.getState().canvases).toEqual([
      { id: first, name: '画布 1', icon: 'square' },
      { id: second, name: '调试', icon: 'bug' },
    ]);
  });

  test('拖动排序：挪到第 index 个位置，越界时夹到两头', async () => {
    const list = await startList([first, second, third], first);
    await list.dispatch('moveCanvas', { canvasId: first, index: 2 });
    expect(list.getState().canvases.map((canvas) => canvas.id)).toEqual([second, third, first]);
    await list.dispatch('moveCanvas', { canvasId: first, index: -5 });
    expect(list.getState().canvases.map((canvas) => canvas.id)).toEqual([first, second, third]);
    await list.dispatch('moveCanvas', { canvasId: second, index: 99 });
    expect(list.getState().canvases.map((canvas) => canvas.id)).toEqual([first, third, second]);
  });

  test('删当前画布先切到它后面那张，没有就前面那张；删别的画布不切', async () => {
    const list = await startList([first, second, third], second);
    await list.dispatch('deleteCanvas', { canvasId: second });
    expect(list.getState().activeCanvasId).toBe(third);
    await list.dispatch('deleteCanvas', { canvasId: third });
    expect(list.getState().activeCanvasId).toBe(first);
    const another = await startList([first, second], first);
    await another.dispatch('deleteCanvas', { canvasId: second });
    expect(another.getState()).toEqual({
      canvases: [{ id: first, name: '画布 1', icon: 'square' }],
      activeCanvasId: first,
    });
  });

  test('最后一张也能删：删完一张不剩，当前画布是 null', async () => {
    const list = await startList([first], first);
    await list.dispatch('deleteCanvas', { canvasId: first });
    expect(list.getState()).toEqual({ canvases: [], activeCanvasId: null });
  });

  test('撤销删除（需求 0196）：放回原来的位置并切过去；最后一张删光了也能放回来；还在的画布放不回去', async () => {
    const list = await startList([first, second, third], first);
    const removed = { id: second, name: '调试', icon: 'bug' };
    await list.dispatch('deleteCanvas', { canvasId: second });
    await list.dispatch('restoreCanvas', { canvas: removed, index: 1 });
    expect(list.getState().canvases.map((canvas) => canvas.id)).toEqual([first, second, third]);
    expect(list.getState().activeCanvasId).toBe(second);
    await expect(list.dispatch('restoreCanvas', { canvas: removed, index: 0 })).rejects.toThrow(
      '还在',
    );
    const empty = await startList([], null);
    await empty.dispatch('restoreCanvas', { canvas: removed, index: 5 });
    expect(empty.getState()).toEqual({ canvases: [removed], activeCanvasId: second });
  });

  test('一张画布都没有时新建：新画布成为当前画布', async () => {
    const list = await startList([], null);
    const { canvasId } = await list.dispatch('createCanvas', { name: '画布 1', icon: 'code' });
    expect(list.getState()).toEqual({
      canvases: [{ id: canvasId, name: '画布 1', icon: 'code' }],
      activeCanvasId: canvasId,
    });
  });

  test('切换画布；操作不存在的画布时报错', async () => {
    const list = await startList([first, second], first);
    await list.dispatch('activateCanvas', { canvasId: second });
    expect(list.getState().activeCanvasId).toBe(second);
    await expect(list.dispatch('activateCanvas', { canvasId: third })).rejects.toThrow('没有画布');
    await expect(list.dispatch('renameCanvas', { canvasId: third, name: 'x' })).rejects.toThrow(
      '没有画布',
    );
  });

  test('当前画布不在列表里、有画布却没有当前画布、没画布却有当前画布，都建不起来', async () => {
    await expect(startList([first], second)).rejects.toThrow('建不起来');
    await expect(startList([first], null)).rejects.toThrow('建不起来');
    await expect(startList([], first)).rejects.toThrow('建不起来');
  });
});

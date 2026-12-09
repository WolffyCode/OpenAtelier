import { defineModel, type CanvasId, type Context, type ModelHandleOf } from '@openatelier/sdk';
import { z } from 'zod';
import { canvasIdSchema, createCanvasId } from '../ids.ts';

/** 画布列表里的一张画布：名字和图标归画布列表管，画布模型只管布局。 */
export interface CanvasSummary {
  readonly id: CanvasId;
  readonly name: string;
  readonly icon: string;
}

/** 画布列表模型的状态：有哪些画布、顺序、当前是哪张。 */
export interface CanvasListState {
  readonly canvases: readonly CanvasSummary[];
  /** 一张画布都没有时是 `null`；有画布时一定是其中一张。 */
  readonly activeCanvasId: CanvasId | null;
}

const canvasSummarySchema = z.object({
  id: canvasIdSchema,
  name: z.string().min(1),
  icon: z.string().min(1),
});

const canvasListParamsSchema = z
  .object({
    canvases: z.array(canvasSummarySchema),
    activeCanvasId: canvasIdSchema.nullable(),
  })
  .refine(
    (params) =>
      params.activeCanvasId === null
        ? params.canvases.length === 0
        : params.canvases.some((canvas) => canvas.id === params.activeCanvasId),
    { message: '有画布时当前画布要在画布列表里，一张都没有时当前画布是 null' },
  );

const canvasTarget = z.object({ canvasId: canvasIdSchema });
const nothing = z.void();

function requireCanvas(state: CanvasListState, canvasId: CanvasId): CanvasSummary {
  const canvas = state.canvases.find((candidate) => candidate.id === canvasId);
  if (canvas === undefined) {
    throw new Error(`没有画布 ${canvasId}`);
  }
  return canvas;
}

function updateCanvas(
  state: CanvasListState,
  canvasId: CanvasId,
  change: Partial<Omit<CanvasSummary, 'id'>>,
): CanvasListState {
  requireCanvas(state, canvasId);
  const canvases = state.canvases.map((canvas) =>
    canvas.id === canvasId ? { ...canvas, ...change } : canvas,
  );
  return { ...state, canvases };
}

/** 删掉一张画布后该切到哪张：它后面那张，没有就前面那张；一张不剩就是 `null`。 */
function neighborAfterDelete(state: CanvasListState, canvasId: CanvasId): CanvasId | null {
  const index = state.canvases.findIndex((canvas) => canvas.id === canvasId);
  const neighbor = state.canvases[index + 1] ?? state.canvases[index - 1];
  return neighbor?.id ?? null;
}

function deleteCanvas(state: CanvasListState, canvasId: CanvasId): CanvasListState {
  requireCanvas(state, canvasId);
  const nextActive =
    state.activeCanvasId === canvasId ? neighborAfterDelete(state, canvasId) : state.activeCanvasId;
  return {
    canvases: state.canvases.filter((canvas) => canvas.id !== canvasId),
    activeCanvasId: nextActive,
  };
}

/** 撤销删除：放回第 `index` 个位置（超出两头的按两头算）并切过去。 */
function restoreCanvas(
  state: CanvasListState,
  canvas: CanvasSummary,
  index: number,
): CanvasListState {
  if (state.canvases.some((candidate) => candidate.id === canvas.id)) {
    throw new Error(`画布 ${canvas.id} 还在，不用放回去`);
  }
  const clampedIndex = Math.min(Math.max(index, 0), state.canvases.length);
  return { canvases: state.canvases.toSpliced(clampedIndex, 0, canvas), activeCanvasId: canvas.id };
}

function moveCanvas(state: CanvasListState, canvasId: CanvasId, index: number): CanvasListState {
  const canvas = requireCanvas(state, canvasId);
  const others = state.canvases.filter((candidate) => candidate.id !== canvasId);
  const clampedIndex = Math.min(Math.max(index, 0), others.length);
  return { ...state, canvases: others.toSpliced(clampedIndex, 0, canvas) };
}

/** 画布列表的模型 `openatelier.core/canvas-list`。打开时的参数就是初始状态。 */
export const canvasListModel = defineModel({
  type: 'openatelier.core/canvas-list',
  params: canvasListParamsSchema,
  commands: {
    createCanvas: {
      input: z.object({ name: z.string().min(1), icon: z.string().min(1) }),
      output: z.object({ canvasId: canvasIdSchema }),
      describe: '新建一张画布，排在最后并切过去',
      visibility: 'public',
      risk: 'safe',
    },
    renameCanvas: {
      input: canvasTarget.extend({ name: z.string().min(1) }),
      output: nothing,
      describe: '给画布改名',
      visibility: 'public',
      risk: 'safe',
    },
    setCanvasIcon: {
      input: canvasTarget.extend({ icon: z.string().min(1) }),
      output: nothing,
      describe: '换画布的图标',
      visibility: 'public',
      risk: 'safe',
    },
    moveCanvas: {
      input: canvasTarget.extend({ index: z.number().int() }),
      output: nothing,
      describe: '把画布挪到画布列表的第 index 个位置',
      visibility: 'public',
      risk: 'safe',
    },
    deleteCanvas: {
      input: canvasTarget,
      output: nothing,
      describe: '删除画布，连同上面的卡片；最后一张也能删。删的是当前画布就切到相邻那张',
      visibility: 'public',
      risk: 'destructive',
    },
    restoreCanvas: {
      input: z.object({ canvas: canvasSummarySchema, index: z.number().int() }),
      output: nothing,
      describe:
        '撤销删除画布：把刚删掉的那张放回画布列表第 index 个位置并切过去；它的卡和页签内容由存储那边记着的那份带回来',
      // 只给外壳的「撤销」用：放回去的必须是这次打开里刚删掉的那张，不然只是一张同名的空画布
      visibility: 'internal',
      risk: 'safe',
    },
    activateCanvas: {
      input: canvasTarget,
      output: nothing,
      describe: '切到这张画布',
      visibility: 'public',
      risk: 'read',
    },
    loadCanvases: {
      input: canvasListParamsSchema,
      output: nothing,
      describe:
        '整个换成从存储里重新读出来的画布列表：别的页面改了画布列表，或者这个页面接管了编辑。传进来的必须就是存储里那一份',
      visibility: 'internal',
      // 标 read 的前提是传进来的就是存储里那一份（现在只有运行时重新读存储后调它），换上去不改存储里的东西。能编辑的
      // 窗口里传另一份列表进来，变化追踪会照着删画布、写画布列表，那就不是 read 了
      risk: 'read',
    },
  },
  create(_ctx: Context, params: CanvasListState) {
    return {
      state: params,
      commands: {
        createCanvas: ({ name, icon }, { getState, setState }) => {
          const canvasId = createCanvasId();
          const canvases = [...getState().canvases, { id: canvasId, name, icon }];
          setState({ canvases, activeCanvasId: canvasId });
          return { canvasId };
        },
        renameCanvas: ({ canvasId, name }, { getState, setState }) => {
          setState(updateCanvas(getState(), canvasId, { name }));
        },
        setCanvasIcon: ({ canvasId, icon }, { getState, setState }) => {
          setState(updateCanvas(getState(), canvasId, { icon }));
        },
        moveCanvas: ({ canvasId, index }, { getState, setState }) => {
          setState(moveCanvas(getState(), canvasId, index));
        },
        deleteCanvas: ({ canvasId }, { getState, setState }) => {
          setState(deleteCanvas(getState(), canvasId));
        },
        restoreCanvas: ({ canvas, index }, { getState, setState }) => {
          setState(restoreCanvas(getState(), canvas, index));
        },
        activateCanvas: ({ canvasId }, { getState, setState }) => {
          requireCanvas(getState(), canvasId);
          setState({ ...getState(), activeCanvasId: canvasId });
        },
        loadCanvases: (loaded, { setState }) => {
          setState(loaded);
        },
      },
    };
  },
});

/** 画布列表模型的句柄类型。 */
export type CanvasListHandle = ModelHandleOf<typeof canvasListModel>;

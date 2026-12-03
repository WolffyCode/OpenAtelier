import { defineModel, type Context, type ModelHandleOf } from '@openatelier/sdk';
import { z } from 'zod';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import {
  activateTab,
  addTab,
  closeCard,
  closeTab,
  createCard,
  maximizeCard,
  mergeCards,
  moveCard,
  moveTab,
  resizeCard,
  setCardPinned,
} from './canvas-commands.ts';
import {
  canvasParamsSchema,
  gridRectSchema,
  newTabSchema,
  type CanvasParams,
  type CanvasState,
} from './canvas-state.ts';

const MIN_INDEX = 0;
const nothing = z.void();
const columnSchema = z.number().int().min(MIN_INDEX);
const cardTarget = z.object({ cardId: cardIdSchema });
const tabTarget = z.object({ tabId: tabIdSchema });
const gridCellSchema = z.object({ col: columnSchema, row: columnSchema });
const gridSizeSchema = gridRectSchema.pick({ w: true, h: true });
const tabDestinationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('card'), cardId: cardIdSchema, index: z.number().int().optional() }),
  z.object({ kind: z.literal('new-card'), rect: gridRectSchema }),
]);

/** 画布的模型 `openatelier.core/canvas`：卡片和页签都是它的状态，每个改布局的操作都是它的一条命令。 */
export const canvasModel = defineModel({
  type: 'openatelier.core/canvas',
  params: canvasParamsSchema,
  commands: {
    createCard: {
      input: z.object({
        tab: newTabSchema,
        size: gridSizeSchema,
        at: gridCellSchema.optional(),
        viewCol: columnSchema,
      }),
      output: z.object({ cardId: cardIdSchema, tabId: tabIdSchema }),
      describe:
        '新建一张卡，里面一个页签：先盖住 at 那一格，放不下找当前这一屏的空位，再不行接在最右边',
      visibility: 'public',
      risk: 'safe',
    },
    moveCard: {
      input: cardTarget.extend({ rect: gridRectSchema }),
      output: nothing,
      describe: '把没固定的卡挪到 rect；那里放不下就报错',
      visibility: 'public',
      risk: 'safe',
    },
    resizeCard: {
      input: cardTarget.extend({ rect: gridRectSchema }),
      output: nothing,
      describe: '把卡缩放成 rect；那里放不下就报错',
      visibility: 'public',
      risk: 'safe',
    },
    closeCard: {
      input: cardTarget.extend({ viewCol: columnSchema }),
      output: nothing,
      describe: '关掉一张卡，连同里面所有页签；viewCol 是视口此刻看到的第一列',
      visibility: 'public',
      risk: 'safe',
    },
    pinCard: {
      input: cardTarget.extend({ isPinned: z.boolean(), viewCol: columnSchema }),
      output: z.enum(['pinned', 'unpinned', 'zone-full']),
      describe:
        '固定或取消固定一张卡，滚动画布里的其他卡在屏幕上不动；固定区放不下时返回 zone-full',
      visibility: 'public',
      risk: 'safe',
    },
    maximizeCard: {
      input: z.object({ cardId: cardIdSchema.nullable() }),
      output: nothing,
      describe: '临时放大一张卡；cardId 为 null 时还原',
      visibility: 'public',
      risk: 'safe',
    },
    mergeCards: {
      input: z.object({
        sourceCardId: cardIdSchema,
        targetCardId: cardIdSchema,
        viewCol: columnSchema,
      }),
      output: nothing,
      describe: '把整张卡并进另一张卡，页签都挪过去；viewCol 是视口此刻看到的第一列',
      visibility: 'public',
      risk: 'safe',
    },
    addTab: {
      input: cardTarget.extend({ tab: newTabSchema }),
      output: z.object({ tabId: tabIdSchema }),
      describe: '在卡里新增一个页签并切过去',
      visibility: 'public',
      risk: 'safe',
    },
    closeTab: {
      input: tabTarget.extend({ viewCol: columnSchema }),
      output: nothing,
      describe: '关掉一个页签；卡里最后一个页签关掉，卡也一起关掉；viewCol 是视口此刻看到的第一列',
      visibility: 'public',
      risk: 'safe',
    },
    activateTab: {
      input: tabTarget,
      output: nothing,
      describe: '切到某个页签',
      visibility: 'public',
      risk: 'safe',
    },
    moveTab: {
      input: tabTarget.extend({ to: tabDestinationSchema, viewCol: columnSchema }),
      output: nothing,
      describe:
        '挪动页签：换到别的卡、在自己的卡里调顺序、拖出来变成新卡；viewCol 是视口此刻看到的第一列',
      visibility: 'public',
      risk: 'safe',
    },
    scrollTo: {
      input: z.object({ col: columnSchema }),
      output: nothing,
      describe: '记下滚动画布看到的第一列',
      visibility: 'public',
      risk: 'safe',
    },
  },
  create(_ctx: Context, params: CanvasParams) {
    const initialState: CanvasState = { ...params, maximizedCardId: null };
    return {
      state: initialState,
      commands: {
        createCard: (input, { getState, setState }) => {
          const result = createCard(getState(), input);
          setState(result.state);
          return result.output;
        },
        moveCard: ({ cardId, rect }, { getState, setState }) => {
          setState(moveCard(getState(), cardId, rect));
        },
        resizeCard: ({ cardId, rect }, { getState, setState }) => {
          setState(resizeCard(getState(), cardId, rect));
        },
        closeCard: (input, { getState, setState }) => {
          setState(closeCard(getState(), input));
        },
        pinCard: (input, { getState, setState }) => {
          const result = setCardPinned(getState(), input);
          setState(result.state);
          return result.output;
        },
        maximizeCard: ({ cardId }, { getState, setState }) => {
          setState(maximizeCard(getState(), cardId));
        },
        mergeCards: (input, { getState, setState }) => {
          setState(mergeCards(getState(), input));
        },
        addTab: ({ cardId, tab }, { getState, setState }) => {
          const result = addTab(getState(), cardId, tab);
          setState(result.state);
          return result.output;
        },
        closeTab: (input, { getState, setState }) => {
          setState(closeTab(getState(), input));
        },
        activateTab: ({ tabId }, { getState, setState }) => {
          setState(activateTab(getState(), tabId));
        },
        moveTab: (input, { getState, setState }) => {
          setState(moveTab(getState(), input));
        },
        scrollTo: ({ col }, { getState, setState }) => {
          setState({ ...getState(), scrollCol: col });
        },
      },
    };
  },
});

/** 画布模型的句柄类型。 */
export type CanvasHandle = ModelHandleOf<typeof canvasModel>;

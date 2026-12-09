import { defineModel, MIN_CARD_SIZE, type Context, type ModelHandleOf } from '@openatelier/sdk';
import { z } from 'zod';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import { followMovedTabs } from '../routing/follow-tabs.ts';
import { openFromTab } from '../routing/open-delivery.ts';
import { setJumpRules } from '../routing/set-jump-rules.ts';
import {
  activateTab,
  focusTab,
  addTab,
  closeCard,
  closeOtherTabs,
  closeTab,
  createCard,
  fillBlankTab,
  maximizeCard,
  mergeCards,
  moveCard,
  moveCards,
  moveTab,
  raiseCard,
  renameTab,
  reopenClosed,
  setCamera,
} from './canvas-commands.ts';
import {
  cameraSchema,
  canvasParamsSchema,
  contentTabSchema,
  jumpRuleSchema,
  jumpRulesSchema,
  newTabSchema,
  RECENTLY_CLOSED_LIMIT,
  TAB_ALIAS_MAX_LENGTH,
  worldRectSchema,
  type CanvasParams,
  type CanvasState,
} from './canvas-state.ts';

const nothing = z.void();
const cardTarget = z.object({ cardId: cardIdSchema });
const tabTarget = z.object({ tabId: tabIdSchema });
const gridSizeSchema = z.object({
  w: z.number().int().min(MIN_CARD_SIZE.w),
  h: z.number().int().min(MIN_CARD_SIZE.h),
});
const worldPointSchema = z.object({ x: z.number().finite(), y: z.number().finite() });
const cellSchema = z.object({ w: z.number().positive(), h: z.number().positive() });
// 画布此刻看到的样子：视口在世界里是哪一块、一格多大；只有界面量得到，由界面报给运行时
const canvasViewSchema = z.object({ viewport: worldRectSchema, cell: cellSchema });
const besideCardSchema = z.object({ cardId: cardIdSchema, side: z.enum(['right', 'bottom']) });
const tabDestinationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('card'), cardId: cardIdSchema, index: z.number().int().optional() }),
  z.object({ kind: z.literal('new-card'), rect: worldRectSchema }),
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
        view: canvasViewSchema,
        at: worldPointSchema.optional(),
        beside: besideCardSchema.optional(),
      }),
      output: z.object({ cardId: cardIdSchema, tabId: tabIdSchema }),
      describe:
        '新建一张卡，里面一个页签（空白页签或内容页签），排在最上面；size 是格子数，按 view.cell 换成像素。给了 beside 就放在那张卡的右边或下面，挡路的接着往后找；给了 at（世界坐标）就放在那里，被占了在 300 像素内找空位；都没给就在 view.viewport 里找空位。自动找的位置不盖住别的卡',
      visibility: 'public',
      risk: 'safe',
    },
    moveCard: {
      input: cardTarget.extend({ rect: worldRectSchema }),
      output: nothing,
      describe: '把一张卡摆到 rect（世界像素）：挪位置、改大小都走它，只动这一张，叠在别的卡上也行',
      visibility: 'public',
      risk: 'safe',
    },
    moveCards: {
      input: z.object({
        moves: z.array(z.object({ cardId: cardIdSchema, rect: worldRectSchema })),
      }),
      output: nothing,
      describe:
        '一次摆好几张卡：moves 里每项一张卡和它的 rect（世界像素），一次改完；只动给了的这几张，哪张不在就整批不改。一键整理和撤销整理都走它',
      visibility: 'public',
      risk: 'safe',
    },
    raiseCard: {
      input: cardTarget,
      output: nothing,
      describe: '把一张卡排到最上面',
      visibility: 'public',
      risk: 'read',
    },
    closeCard: {
      input: cardTarget,
      output: nothing,
      describe: '关掉一张卡，连同里面所有页签',
      visibility: 'public',
      risk: 'safe',
    },
    maximizeCard: {
      input: z.object({ cardId: cardIdSchema.nullable() }),
      output: nothing,
      describe: '临时放大一张卡；cardId 为 null 时还原',
      visibility: 'public',
      risk: 'read',
    },
    mergeCards: {
      input: z.object({
        sourceCardId: cardIdSchema,
        targetCardId: cardIdSchema,
        index: z.number().int().min(0).optional(),
      }),
      output: nothing,
      describe: '把整张卡并进另一张卡，页签都挪过去；给了 index 就插在目标卡页签条的那个位置',
      visibility: 'public',
      risk: 'safe',
    },
    addTab: {
      input: cardTarget.extend({ tab: newTabSchema }),
      output: z.object({ tabId: tabIdSchema }),
      describe: '在卡里新增一个页签（空白页签或内容页签）并切过去',
      visibility: 'public',
      risk: 'safe',
    },
    fillBlankTab: {
      input: tabTarget.extend({ tab: contentTabSchema, size: gridSizeSchema, cell: cellSchema }),
      output: nothing,
      describe:
        '把一个空白页签换成内容页签：页签 id 和位置不变，切成当前页签；不是空白页签就报错。卡是刚新增、只有这一个页签、还没调过大小的空白卡时，长到 size（这种卡想要的格子数，按 cell 换成像素）：左上角不动，不挤别的卡',
      visibility: 'public',
      risk: 'safe',
    },
    closeTab: {
      input: tabTarget,
      output: nothing,
      describe: '关掉一个页签；卡里最后一个页签关掉，卡也一起关掉',
      visibility: 'public',
      risk: 'safe',
    },
    closeOtherTabs: {
      input: tabTarget,
      output: nothing,
      describe: '这个页签所在的卡只留它，别的页签一起关掉',
      visibility: 'public',
      risk: 'safe',
    },
    reopenClosed: {
      input: nothing,
      output: z.object({ cardId: cardIdSchema, tabId: tabIdSchema }).nullable(),
      describe: `把这张画布上最后关掉的页签或卡开回来（最近 ${RECENTLY_CLOSED_LIMIT} 个，倒着一个个开）：卡回到原来的位置、排在最上面；页签插回原来那张卡的原位置，那张卡也关了就按它原来的位置和大小开一张。输出开回来的卡和切到的页签，什么都没关过时是 null`,
      visibility: 'public',
      risk: 'safe',
    },
    // 切页签、挪镜头、置顶、临时放大只动「怎么看」：当前页签、镜头、叠放先后存进画布也标 read，只读窗口里改了不存，不吃亏
    activateTab: {
      input: tabTarget,
      output: nothing,
      describe: '切到某个页签',
      visibility: 'public',
      risk: 'read',
    },
    focusTab: {
      input: tabTarget,
      output: nothing,
      describe: '切到某个页签，并让它所在的卡看得见：别的卡临时放大着就先还原放大',
      visibility: 'public',
      risk: 'read',
    },
    moveTab: {
      input: tabTarget.extend({ to: tabDestinationSchema }),
      output: nothing,
      describe:
        '挪动页签：换到别的卡（index 是插到第几个）、在自己的卡里调顺序，或者拖出来变成一张新卡放在 rect（世界像素），排在最上面',
      visibility: 'public',
      risk: 'safe',
    },
    renameTab: {
      input: tabTarget.extend({ alias: z.string().nullable() }),
      output: nothing,
      describe: `给内容页签改别名：只改这个页签在画布上显示的名字，去掉前后空白，最多 ${TAB_ALIAS_MAX_LENGTH} 个字；null 或空串是去掉别名、显示回原名`,
      visibility: 'public',
      risk: 'safe',
    },
    setJumpRules: {
      input: z.object({ rules: z.record(z.string(), jumpRulesSchema) }),
      output: nothing,
      describe:
        '把几个页签自己改的跳转规则各自整套换掉：rules 是页签 id → 那个页签的规则（只含跟出厂默认不一样的）；恢复出厂默认就是换成空的；组固定住的卡不动；有一个不对就一个都不改',
      visibility: 'public',
      risk: 'safe',
    },
    openFromTab: {
      input: z.object({
        sourceTabId: tabIdSchema,
        kind: z.string().min(1),
        factory: jumpRuleSchema,
        tab: contentTabSchema,
        size: gridSizeSchema,
        showingTabIds: z.array(tabIdSchema),
        placement: z.enum(['rule', 'new-card']).optional(),
        view: canvasViewSchema,
      }),
      output: z.object({
        status: z.enum(['opened', 'focused']),
        cardId: cardIdSchema,
        tabId: tabIdSchema,
        isNewCard: z.boolean(),
        isFallback: z.boolean(),
      }),
      describe:
        '按发起页签的跳转规则投递一次打开：定目标卡，开着就切过去，否则新增页签或新开一张卡（在 view.viewport 里找空位，size 按 view.cell 换成像素）；factory 是发起组件 opens 里这种场景的出厂默认，showingTabIds 是画布上显示着同一个东西的页签；placement 是 new-card 时不看规则，总是新开一张卡，也不改规则',
      visibility: 'public',
      risk: 'safe',
    },
    setCamera: {
      input: z.object({ camera: cameraSchema }),
      output: nothing,
      describe: '记下镜头：画布区左上角对着世界里哪一点、缩放多少（0.1～2）',
      visibility: 'public',
      risk: 'read',
    },
  },
  create(_ctx: Context, params: CanvasParams) {
    const initialState: CanvasState = { ...params, maximizedCardId: null, recentlyClosed: [] };
    return {
      state: initialState,
      commands: {
        createCard: (input, { getState, setState }) => {
          const result = createCard(getState(), input);
          setState(result.state);
          return result.output;
        },
        moveCard: ({ cardId, rect }, { getState, setState }) =>
          setState(moveCard(getState(), cardId, rect)),
        moveCards: ({ moves }, { getState, setState }) => setState(moveCards(getState(), moves)),
        raiseCard: ({ cardId }, { getState, setState }) => setState(raiseCard(getState(), cardId)),
        closeCard: ({ cardId }, { getState, setState }) => setState(closeCard(getState(), cardId)),
        maximizeCard: ({ cardId }, { getState, setState }) =>
          setState(maximizeCard(getState(), cardId)),
        // 挪页签、并卡之后，规则和固定目标跟着页签走（需求 0003）
        mergeCards: (input, { getState, setState }) =>
          setState(followMovedTabs(getState(), mergeCards(getState(), input))),
        addTab: ({ cardId, tab }, { getState, setState }) => {
          const result = addTab(getState(), cardId, tab);
          setState(result.state);
          return result.output;
        },
        fillBlankTab: (input, { getState, setState }) => setState(fillBlankTab(getState(), input)),
        closeTab: ({ tabId }, { getState, setState }) => setState(closeTab(getState(), tabId)),
        closeOtherTabs: ({ tabId }, { getState, setState }) =>
          setState(closeOtherTabs(getState(), tabId)),
        reopenClosed: (_input, { getState, setState }) => {
          const result = reopenClosed(getState());
          setState(result.state);
          return result.output;
        },
        activateTab: ({ tabId }, { getState, setState }) =>
          setState(activateTab(getState(), tabId)),
        focusTab: ({ tabId }, { getState, setState }) => setState(focusTab(getState(), tabId)),
        moveTab: (input, { getState, setState }) =>
          setState(followMovedTabs(getState(), moveTab(getState(), input))),
        renameTab: (input, { getState, setState }) => setState(renameTab(getState(), input)),
        setJumpRules: (input, { getState, setState }) => setState(setJumpRules(getState(), input)),
        openFromTab: (input, { getState, setState }) => {
          const result = openFromTab(getState(), input);
          setState(result.state);
          return result.output;
        },
        setCamera: ({ camera }, { getState, setState }) => setState(setCamera(getState(), camera)),
      },
    };
  },
});

/** 画布模型的句柄类型。 */
export type CanvasHandle = ModelHandleOf<typeof canvasModel>;

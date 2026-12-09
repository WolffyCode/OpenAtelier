import { defineModel, type Context, type ModelHandleOf } from '@openatelier/sdk';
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
  dropCard,
  maximizeCard,
  mergeCards,
  moveCard,
  moveTab,
  renameTab,
  resizeCard,
  floatCard,
  setCardStatus,
} from './canvas-commands.ts';
import {
  canvasParamsSchema,
  contentTabSchema,
  floatBoxSchema,
  gridRectSchema,
  jumpRuleSchema,
  jumpRulesSchema,
  newTabSchema,
  TAB_ALIAS_MAX_LENGTH,
  type CanvasParams,
  type CanvasState,
} from './canvas-state.ts';

const MIN_INDEX = 0;
const nothing = z.void();
const columnSchema = z.number().int().min(MIN_INDEX);
const cardTarget = z.object({ cardId: cardIdSchema });
const tabTarget = z.object({ tabId: tabIdSchema });
const gridCellSchema = z.object({ col: columnSchema, row: columnSchema });
const cardStatusSchema = z.enum(['normal', 'pinned', 'floating']);
const gridSizeSchema = gridRectSchema.pick({ w: true, h: true });
// 界面量到的屏幕格子：滚到一半的卡左边可能在屏幕外（负数），模型会把它夹回一屏里
const screenRectSchema = z.object({
  col: z.number().int(),
  row: z.number().int(),
  w: z.number().int(),
  h: z.number().int(),
});
const insertSideSchema = z.enum(['left', 'right', 'top', 'bottom']);
const besideTargetSchema = z.object({ targetCardId: cardIdSchema, side: insertSideSchema });
const tabDestinationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('card'), cardId: cardIdSchema, index: z.number().int().optional() }),
  z.object({ kind: z.literal('new-card'), rect: gridRectSchema }),
  besideTargetSchema.extend({ kind: z.literal('beside'), size: gridSizeSchema }),
]);
const cardDropSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rect'), rect: gridRectSchema }),
  besideTargetSchema.extend({ kind: z.literal('beside') }),
  z.object({ kind: z.literal('merge'), targetCardId: cardIdSchema }),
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
        beside: besideTargetSchema.optional(),
        viewCol: columnSchema,
      }),
      output: z.object({ cardId: cardIdSchema, tabId: tabIdSchema }),
      describe:
        '新建一张卡，里面一个页签（空白页签或内容页签）：给了 beside 就插到那张普通卡的 left/right/top/bottom 缝里（压到的卡往下或往右让开，插到下面时高按下面剩的行数截短）；否则左上角落在 at 那一格，压住的卡向右让开；都没给就在当前这一屏里找空位',
      visibility: 'public',
      risk: 'safe',
    },
    moveCard: {
      input: cardTarget.extend({ rect: gridRectSchema }),
      output: nothing,
      describe: '把一张占网格的卡挪到 rect，压住的同层卡向右让开；放不下就报错',
      visibility: 'public',
      risk: 'safe',
    },
    dropCard: {
      input: cardTarget.extend({ to: cardDropSchema, viewCol: columnSchema }),
      output: nothing,
      describe:
        '拖一张占网格的卡松手：普通卡先让它那一排紧挨着的卡往左补上空位，再放到 to：空白处的 rect（压住的卡向右让开）、插到一张普通卡的 left/right/top/bottom 缝里（压到的卡往下或往右让开）、或并进一张卡',
      visibility: 'public',
      risk: 'safe',
    },
    resizeCard: {
      input: cardTarget.extend({ rect: gridRectSchema }),
      output: nothing,
      describe:
        '把一张占网格的卡缩放成 rect：左边界往左伸时挡路的同层卡向左顶，顶到墙就由近到远缩小；否则压住的卡向右让开；放不下就报错',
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
    setCardStatus: {
      input: cardTarget.extend({
        status: cardStatusSchema,
        box: floatBoxSchema,
        screenRect: screenRectSchema,
        viewCol: columnSchema,
      }),
      output: nothing,
      describe:
        '把一张卡换成普通、固定或悬浮；box 是这张卡此刻在画布区里占的比例，换成悬浮时按它定位；screenRect 是它此刻吸附到的屏幕格子，悬浮的卡回到网格时按它定位；viewCol 是视口此刻看到的第一列',
      visibility: 'public',
      risk: 'safe',
    },
    floatCard: {
      input: cardTarget.extend({ box: floatBoxSchema }),
      output: nothing,
      describe: '把一张悬浮的卡挪到画布区里的某个比例位置',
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
      describe: '在卡里新增一个页签（空白页签或内容页签）并切过去',
      visibility: 'public',
      risk: 'safe',
    },
    fillBlankTab: {
      input: tabTarget.extend({ tab: contentTabSchema, size: gridSizeSchema }),
      output: nothing,
      describe:
        '把一个空白页签换成内容页签：页签 id 和位置不变，切成当前页签；不是空白页签就报错。卡是刚新增、只有这一个页签、还没调过大小的空白卡时，按 size（这种卡想要的大小）摆：左上角不动，超出底边往上挪，挡路的同层卡照缩放让开，让不开就不改大小',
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
    closeOtherTabs: {
      input: tabTarget.extend({ viewCol: columnSchema }),
      output: nothing,
      describe: '这个页签所在的卡只留它，别的页签一起关掉；viewCol 是视口此刻看到的第一列',
      visibility: 'public',
      risk: 'safe',
    },
    // 切页签、滚动、临时放大只动「怎么看」：当前页签、滚到哪一列存进画布也标 read，只读窗口里改了不存，不吃亏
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
      input: tabTarget.extend({ to: tabDestinationSchema, viewCol: columnSchema }),
      output: nothing,
      describe:
        '挪动页签：换到别的卡、在自己的卡里调顺序、拖出来变成新卡放在 rect、或者变成新卡插到一张普通卡的前后（insert）；viewCol 是视口此刻看到的第一列',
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
        viewCol: columnSchema,
      }),
      output: z.object({
        status: z.enum(['opened', 'focused']),
        cardId: cardIdSchema,
        tabId: tabIdSchema,
        isNewCard: z.boolean(),
        isFallback: z.boolean(),
      }),
      describe:
        '按发起页签的跳转规则投递一次打开：定目标卡，开着就切过去，否则新增页签或新开一张卡；factory 是发起组件 opens 里这种场景的出厂默认，showingTabIds 是画布上显示着同一个东西的页签；placement 是 new-card 时不看规则，总是新开一张卡，也不改规则',
      visibility: 'public',
      risk: 'safe',
    },
    scrollTo: {
      input: z.object({ col: columnSchema }),
      output: nothing,
      describe: '记下滚动画布看到的第一列',
      visibility: 'public',
      risk: 'read',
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
        moveCard: ({ cardId, rect }, { getState, setState }) =>
          setState(moveCard(getState(), cardId, rect)),
        dropCard: (input, { getState, setState }) =>
          setState(followMovedTabs(getState(), dropCard(getState(), input))),
        resizeCard: ({ cardId, rect }, { getState, setState }) =>
          setState(resizeCard(getState(), cardId, rect)),
        closeCard: (input, { getState, setState }) => setState(closeCard(getState(), input)),
        setCardStatus: (input, { getState, setState }) =>
          setState(setCardStatus(getState(), input)),
        floatCard: ({ cardId, box }, { getState, setState }) =>
          setState(floatCard(getState(), cardId, box)),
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
        closeTab: (input, { getState, setState }) => setState(closeTab(getState(), input)),
        closeOtherTabs: (input, { getState, setState }) =>
          setState(closeOtherTabs(getState(), input)),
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
        scrollTo: ({ col }, { getState, setState }) => setState({ ...getState(), scrollCol: col }),
      },
    };
  },
});

/** 画布模型的句柄类型。 */
export type CanvasHandle = ModelHandleOf<typeof canvasModel>;

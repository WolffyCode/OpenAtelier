import {
  PluginRoster,
  type CanvasHandle,
  type CardState,
  type CardStatus,
  type CreateBlankCardInput,
  createCardId,
  createClientRoot,
  createMemoryPage,
  createTabId,
  type FloatBox,
  type GridRect,
  scrollViewOf,
  startWorkbench,
  type StoragePlatform,
  TEST_APP,
  VISIBLE_COLS,
  type WorkbenchOptions,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import {
  defineCardType,
  defineComponent,
  defineModel,
  GRID_ROWS,
  z,
  type CanvasId,
  type CardId,
  type Context,
  type KeyboardSettings,
  type Locale,
  type ModelHandleOf,
  type PlatformCapabilities,
  type TabId,
} from '@openatelier/sdk';
import { LocaleProvider, TextArea, useModelState, webView, type ViewProps } from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, onTestFinished } from 'vitest';
import { locators, page, type Locator } from 'vitest/browser';
import type { GridStatus } from './canvas/card-layers.ts';
import { CARD_GAP, GRID_PAD } from './canvas/grid-geometry.ts';
import { scrollCardsToDraw } from './canvas/visible-cards.ts';
import { WorkbenchShortcuts } from './shortcuts/workbench-shortcuts.tsx';
import { createUiStore, UiStoreContext } from './ui-store.ts';
import { WorkbenchContext } from './workbench-context.ts';
import { Workbench } from './workbench.tsx';

// 只给 workbench 自己的组件测试用：一个最小的便签组件、一个起好运行时并挂上界面的工具

const noteModel = defineModel({
  type: 'openatelier.test/note',
  params: z.object({}),
  persisted: z.object({ text: z.string() }),
  persistedVersion: 1,
  commands: {
    write: {
      input: z.object({ text: z.string() }),
      output: z.void(),
      describe: '写字',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(_ctx: Context, _params: Record<string, never>, persisted: { text: string } | undefined) {
    return {
      state: persisted ?? { text: '' },
      commands: { write: ({ text }, { setState }) => setState({ text }) },
      snapshot: ({ text }) => ({ text }),
    };
  },
});

function NoteView(props: ViewProps<ModelHandleOf<typeof noteModel>>): ReactNode {
  const state = useModelState(props.model);
  return (
    <TextArea
      value={state.text}
      disabled={props.isReadOnly}
      onChange={(event) => void props.model.dispatch('write', { text: event.target.value })}
    />
  );
}

/** 测试用的便签组件和卡片类型。 */
export const testNote = {
  component: defineComponent({
    model: noteModel,
    views: { web: webView(NoteView) },
    tab: {
      title: (state) => (state.text === '' ? '便签' : state.text),
      icon: () => 'sticky-note',
      isDirty: (state) => state.text.length > 0,
    },
  }),
  cardType: defineCardType({
    id: 'openatelier.test/note',
    title: { 'zh-CN': '便签', en: 'Note' },
    icon: 'sticky-note',
    color: 'yellow',
    defaultSize: { w: 6, h: 6 },
    component: 'openatelier.test/note',
  }),
};

const NO_CAPABILITIES: PlatformCapabilities = { has: () => false };
const MAC_KEYBOARD: KeyboardSettings = { platform: 'mac', overrides: {} };

/** {@link renderWorkbench} 渲染出来的工作台里，网格一格的像素大小。 */
/**
 * 工作台测试用的启动参数：每次一个新的根上下文；存储默认用一份新的内存版（写入要手动推进调度，
 * 大多数界面测试不看存储），要测存储的界面时传进自己的。
 */
export function testWorkbenchOptions(
  platform: StoragePlatform = createMemoryPage().platform,
): WorkbenchOptions {
  return {
    root: createClientRoot(),
    roster: new PluginRoster(),
    firstCanvas: { name: '画布 1', icon: 'layout-dashboard' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform,
    app: TEST_APP,
  };
}

export const TEST_GRID = { colPx: 30, rowPx: 40 } as const;

/** 编辑器框架各部分的尺寸，跟 workbench.module.css 里的一样（需求 0012）。 */
export const FRAME = {
  /** 左边窄条那一列。 */
  railWidth: 48,
  /** 画布区离窗口右边。 */
  rightGap: 6,
  titlebarHeight: 40,
  statusHeight: 30,
} as const;
const BOTH_SIDES = 2;

// 窗口按格子倒推：一屏的列和行加上画布区四周的边是画布区，再加上四周的顶栏、窄条、状态栏和右边的间距
const WORKBENCH_VIEWPORT = {
  width: FRAME.railWidth + VISIBLE_COLS * TEST_GRID.colPx + BOTH_SIDES * GRID_PAD + FRAME.rightGap,
  height:
    FRAME.titlebarHeight + GRID_ROWS * TEST_GRID.rowPx + BOTH_SIDES * GRID_PAD + FRAME.statusHeight,
};

/** 起一个装好测试便签的运行时。 */
async function startTestRuntime(): Promise<WorkbenchRuntime> {
  const runtime = await startWorkbench(testWorkbenchOptions());
  runtime.components.register(testNote.component);
  runtime.cardTypes.register(testNote.cardType);
  return runtime;
}

// React 只在这个全局开关打开时认 act；只在包着 act 的那一下打开，
// 免得用户事件、定时器引起的更新也要求包 act
async function actInTestEnvironment(work: () => void | Promise<void>): Promise<void> {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(work);
  } finally {
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  }
}

interface Rendered {
  readonly runtime: WorkbenchRuntime;
  readonly container: HTMLElement;
  readonly unmount: () => Promise<void>;
}

async function renderIntoContainer(element: ReactNode): Promise<Omit<Rendered, 'runtime'>> {
  const container = document.createElement('div');
  container.style.height = '600px';
  document.body.append(container);
  const root = createRoot(container);
  await actInTestEnvironment(() => root.render(element));
  const unmount = async (): Promise<void> => {
    await actInTestEnvironment(() => root.unmount());
    container.remove();
  };
  return { container, unmount };
}

/** 把一段界面挂在工作台的上下文里渲染出来；返回运行时和卸载函数。 */
export async function renderInWorkbench(
  children: ReactNode,
  options: { readonly runtime?: WorkbenchRuntime; readonly locale?: Locale } = {},
): Promise<Rendered> {
  const runtime = options.runtime ?? (await startTestRuntime());
  const rendered = await renderIntoContainer(
    <LocaleProvider locale={options.locale ?? 'zh-CN'}>
      <WorkbenchContext value={{ runtime, platform: NO_CAPABILITIES }}>
        <UiStoreContext value={createUiStore()}>
          <WorkbenchShortcuts keyboard={MAC_KEYBOARD}>{children}</WorkbenchShortcuts>
        </UiStoreContext>
      </WorkbenchContext>
    </LocaleProvider>,
  );
  return { runtime, ...rendered };
}

/**
 * 把整个工作台渲染出来，窗口调成一列 30 像素、一行 40 像素（见 {@link TEST_GRID}）；
 * 这条测试结束时卸掉界面、关掉运行时。
 */
export async function renderWorkbench(
  options: {
    readonly runtime?: WorkbenchRuntime;
    readonly locale?: Locale;
    readonly platform?: PlatformCapabilities;
    readonly keyboard?: KeyboardSettings;
  } = {},
): Promise<Rendered> {
  await page.viewport(WORKBENCH_VIEWPORT.width, WORKBENCH_VIEWPORT.height);
  const runtime = options.runtime ?? (await startTestRuntime());
  const rendered = await renderIntoContainer(
    <Workbench
      runtime={runtime}
      locale={options.locale ?? 'zh-CN'}
      platform={options.platform ?? NO_CAPABILITIES}
      keyboard={options.keyboard ?? MAC_KEYBOARD}
    />,
  );
  onTestFinished(async () => {
    // 用例停在拖动半路就结束的，拖动会话还在 window 上听着、body 上还标着正在拖：取消掉，不带进下一条用例
    window.dispatchEvent(new PointerEvent('pointercancel'));
    await rendered.unmount();
    await runtime.dispose();
  });
  return { runtime, ...rendered };
}

/** 当前画布的 id；一张画布都没有时抛错。 */
export function activeCanvasIdOf(runtime: WorkbenchRuntime): CanvasId {
  const { activeCanvasId } = runtime.canvasList.getState();
  if (activeCanvasId === null) {
    throw new Error('一张画布都没有');
  }
  return activeCanvasId;
}

/** 当前画布的模型；还没打开时抛错。 */
export function activeCanvasOf(runtime: WorkbenchRuntime): CanvasHandle {
  const activeCanvasId = activeCanvasIdOf(runtime);
  const canvas = runtime.canvas(activeCanvasId);
  if (canvas === undefined) {
    throw new Error(`当前画布 ${activeCanvasId} 还没打开`);
  }
  return canvas;
}

/**
 * 另外建一张画布，再切回原来那张；返回新画布的 id。
 * 新画布没打开过，上面也没有卡，用来验「东西不会跑到别的画布上」。
 */
export async function addIdleCanvas(
  runtime: WorkbenchRuntime,
  look: { readonly name: string; readonly icon: string },
): Promise<CanvasId> {
  const canvasId = activeCanvasIdOf(runtime);
  const created = await runtime.canvasList.dispatch('createCanvas', look);
  await runtime.canvasList.dispatch('activateCanvas', { canvasId });
  return created.canvasId;
}

/** 直接建一张某种卡片的卡：先建空白卡，再把空白页签换成这种卡片，跟用户点宫格走的是同一条路。 */
export async function createCardOfType(
  runtime: WorkbenchRuntime,
  input: CreateBlankCardInput & { readonly cardTypeId: string },
): Promise<{ cardId: CardId; tabId: TabId }> {
  const created = await runtime.createBlankCard(input);
  await runtime.fillBlankTab({
    canvasId: input.canvasId,
    tabId: created.tabId,
    cardTypeId: input.cardTypeId,
  });
  return created;
}

/** 直接在卡里加一个某种卡片的页签：先加空白页签，再换成这种卡片。 */
export async function addTabOfType(
  runtime: WorkbenchRuntime,
  input: { readonly canvasId: CanvasId; readonly cardId: CardId; readonly cardTypeId: string },
): Promise<{ tabId: TabId }> {
  const added = await runtime.addBlankTab(input);
  await runtime.fillBlankTab({
    canvasId: input.canvasId,
    tabId: added.tabId,
    cardTypeId: input.cardTypeId,
  });
  return added;
}

/**
 * 在当前画布上摆一张卡，正好占 `rect` 那一块；返回卡片 id。
 * 等到界面上的大小也变过去了才返回：卡片的位置和大小带过渡动画，不等就量到半路的值。
 */
export async function placeCard(
  runtime: WorkbenchRuntime,
  rect: GridRect,
  cardTypeId: string = testNote.cardType.id,
): Promise<CardId> {
  const canvasId = activeCanvasIdOf(runtime);
  const at = { col: rect.col, row: rect.row };
  const { cardId } = await createCardOfType(runtime, { canvasId, cardTypeId, at, viewCol: 0 });
  await activeCanvasOf(runtime).dispatch('resizeCard', { cardId, rect });
  // 离眼前太远的卡不画（需求 0023），只等画得出来的那些画好
  const firstCol = Math.round(canvasViewport().scrollLeft / TEST_GRID.colPx);
  const placed = { ...cardStateOf(runtime, cardId), status: 'normal', rect } as const;
  const isDrawn =
    scrollCardsToDraw([placed], scrollViewOf(firstCol), {
      pushedRects: new Map(),
      kept: new Set(),
    }).length > 0;
  if (isDrawn) {
    await expect
      .poll(() => Math.round(cardElement(cardId).getBoundingClientRect().width))
      .toBe(rect.w * TEST_GRID.colPx - CARD_GAP);
  }
  return cardId;
}

function oneNoteTab(): Pick<CardState, 'tabs' | 'activeTabId'> {
  const tab = {
    id: createTabId(),
    kind: 'content',
    component: testNote.component.id,
    params: {},
  } as const;
  return { tabs: [tab], activeTabId: tab.id };
}

/** 一张占网格的卡的状态，不经模型，直接拿来喂纯函数。 */
export function gridCardState(rect: GridRect, status: GridStatus = 'normal'): CardState {
  return { id: createCardId(), status, rect, ...oneNoteTab() };
}

/** 一张悬浮卡的状态，不经模型，直接拿来喂纯函数。 */
export function floatCardState(box: FloatBox): CardState {
  return { id: createCardId(), status: 'floating', box, ...oneNoteTab() };
}

/** 整张画布区那么大的一块：换成悬浮又没特别指定位置时用它。 */
const WHOLE_AREA: FloatBox = { left: 0, top: 0, width: 1, height: 1 };
/** {@link WHOLE_AREA} 盖住的格子：一整屏。悬浮的卡经这里回到网格又没特别指定时用它。 */
const WHOLE_SCREEN: GridRect = { col: 0, row: 0, w: VISIBLE_COLS, h: GRID_ROWS };

/**
 * 直接经模型把一张卡换成普通、固定或悬浮，给用例铺场景用；
 * 界面上换状态是点标题栏的按钮，那条路要单独测。
 */
export async function setCardStatus(
  runtime: WorkbenchRuntime,
  cardId: CardId,
  placement: {
    readonly status: CardStatus;
    readonly box?: FloatBox;
    readonly screenRect?: GridRect;
    readonly viewCol?: number;
  },
): Promise<void> {
  await activeCanvasOf(runtime).dispatch('setCardStatus', {
    cardId,
    status: placement.status,
    box: placement.box ?? WHOLE_AREA,
    screenRect: placement.screenRect ?? WHOLE_SCREEN,
    viewCol: placement.viewCol ?? 0,
  });
}

/** 画布上某张卡的元素。 */
export function cardElement(cardId: CardId): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-card-id="${cardId}"]`);
  if (element === null) {
    throw new Error(`界面上没有卡 ${cardId}`);
  }
  return element;
}

/**
 * 卡片框要去的地方（屏幕坐标）：按它的 style 和它所在那一层的位置算，不等过渡走完。卡片挪位、改大小都带过渡，
 * 机器忙时过渡走得慢，按 getBoundingClientRect 等就超时；要量「界面定下来的位置」用它，要量「这一帧画在哪」
 * （比如拖着的卡跟着指针走）才用 getBoundingClientRect。
 */
export function cardTargetBox(cardId: CardId): {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
} {
  const element = cardElement(cardId);
  const layer = element.offsetParent;
  if (layer === null) {
    throw new Error(`卡 ${cardId} 没有定位用的那一层`);
  }
  const origin = layer.getBoundingClientRect();
  return {
    left: origin.left + layer.clientLeft + Number.parseFloat(element.style.left),
    top: origin.top + layer.clientTop + Number.parseFloat(element.style.top),
    width: Number.parseFloat(element.style.width),
    height: Number.parseFloat(element.style.height),
  };
}

declare module 'vitest/browser' {
  interface LocatorSelectors {
    /** 按卡片 id 找界面上的那张卡。 */
    getByCardId(cardId: CardId): Locator;
  }
}

// page.elementLocator 按元素当时的文字生成定位器，卡里的内容一变就找不到了；按 id 找才稳
locators.extend({
  getByCardId(cardId: CardId) {
    return `css=[data-card-id="${cardId}"]`;
  },
});

/** 界面上某张卡的定位器，用来在这张卡里面按角色找按钮、输入框。 */
export function cardLocator(cardId: CardId): Locator {
  return page.getByCardId(cardId);
}

/** 某张卡的状态；不在当前画布上时抛错。 */
export function cardStateOf(runtime: WorkbenchRuntime, cardId: CardId): CardState {
  const card = activeCanvasOf(runtime)
    .getState()
    .cards.find((each) => each.id === cardId);
  if (card === undefined) {
    throw new Error(`当前画布上没有卡 ${cardId}`);
  }
  return card;
}

/** 某张卡占的格子；它是悬浮的（位置按比例算，不占格子）时抛错。 */
export function cardRectOf(runtime: WorkbenchRuntime, cardId: CardId): GridRect {
  const card = cardStateOf(runtime, cardId);
  if (card.status === 'floating') {
    throw new Error(`卡 ${cardId} 是悬浮的，位置按比例算`);
  }
  return card.rect;
}

/** 某张卡在画布区里占的比例；它不是悬浮的时抛错。 */
export function cardBoxOf(runtime: WorkbenchRuntime, cardId: CardId): FloatBox {
  const card = cardStateOf(runtime, cardId);
  if (card.status !== 'floating') {
    throw new Error(`卡 ${cardId} 不是悬浮的，位置按格子算`);
  }
  return card.box;
}

/** 当前画布横向滚动的那个容器。 */
export function canvasViewport(): HTMLElement {
  const viewport = document.querySelector<HTMLElement>('[data-canvas-viewport]');
  if (viewport === null) {
    throw new Error('界面上没有画布');
  }
  return viewport;
}

const CELL_CENTER = 0.5;

/** 滚动画布上第 `col` 列、第 `row` 行那一格的中心在视口里的坐标（已经算上了滚动位置）。 */
export function cellCenter(col: number, row: number): { x: number; y: number } {
  const viewport = canvasViewport();
  const box = viewport.getBoundingClientRect();
  return {
    x: box.left + GRID_PAD + (col + CELL_CENTER) * TEST_GRID.colPx - viewport.scrollLeft,
    y: box.top + GRID_PAD + (row + CELL_CENTER) * TEST_GRID.rowPx,
  };
}

import {
  PluginTable,
  CARD_GAP,
  type Camera,
  type CanvasHandle,
  type CardState,
  type CreateBlankCardInput,
  createClientRoot,
  createMemoryPage,
  HOME_CAMERA,
  screenPointOf,
  startWorkbench,
  type StoragePlatform,
  VISIBLE_COLS,
  type WorkbenchOptions,
  type WorkbenchRuntime,
  type WorldPoint,
  type WorldRect,
} from '@openatelier/client-core';
import {
  createTestLocalHost,
  createTestPageLoader,
  TEST_APP,
} from '@openatelier/client-core/testing';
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
import { captureDocumentFocus } from './focus-return.ts';
import { LocaleProvider, TextArea, useModelState, webView, type ViewProps } from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { preferReducedMotion } from '@openatelier/testkit/dom';
import { expect, onTestFinished } from 'vitest';
import { locators, page, type Locator } from 'vitest/browser';
import type { AppUpdateEntry } from './app-update/app-update-context.ts';
import type { SafeModeActions } from './safe-mode/safe-mode-actions.ts';
import { WorkbenchShortcuts } from './shortcuts/workbench-shortcuts.tsx';
import { WorkbenchProviders } from './workbench-providers.tsx';
import { Workbench } from './workbench.tsx';
import { prefKeyOf, SHELL_PREFS_OWNER } from './prefs.ts';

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
      icon: () => 'note',
      isDirty: (state) => state.text.length > 0,
    },
  }),
  cardType: defineCardType({
    id: 'openatelier.test/note',
    title: { 'zh-CN': '便签', en: 'Note' },
    icon: 'note',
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
    pluginTable: new PluginTable(),
    firstCanvas: { name: '画布 1', icon: 'code' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'alert' },
    platform,
    app: TEST_APP,
    isUserGesture: () => isInTestGesture,
    captureFocus: captureDocumentFocus,
  };
}

/**
 * 起一个连着假本机 host 的工作台，登记好便签卡片：假 host 和插件加载器在工作台之前就位（页面入口也是这个顺序），测试经
 * `pages.install` 装插件、经 `host` 改注册表。
 */
export async function startWorkbenchWithLocalHost() {
  const options = testWorkbenchOptions();
  const host = createTestLocalHost({ root: options.root });
  const pages = createTestPageLoader({
    root: options.root,
    pluginTable: options.pluginTable,
    host,
  });
  const runtime = await startWorkbench(options);
  runtime.components.register(testNote.component);
  runtime.cardTypes.register(testNote.cardType);
  return { options, host, pages, runtime };
}

// 真入口按最近 1 秒的真点击、按键算（apps/web 的 user-gesture.ts）；界面测试里用 asUserGesture 明说哪一段算
let isInTestGesture = false;

/** 让 `work` 里发起的打开请求算「用户亲手开的」（需求 0190）：镜头跟过去，不出边缘提示。 */
export async function asUserGesture<T>(work: () => Promise<T>): Promise<T> {
  isInTestGesture = true;
  try {
    return await work();
  } finally {
    isInTestGesture = false;
  }
}

/** 测试窗口里一格多大：画布区按它倒推，开卡时插件的格子按它换成像素。 */
// 滚轮的一下手势是 220 毫秒以内（canvas/canvas-wheel.ts），隔开这么久才算下一下
const NEXT_GESTURE_MS = 300;

/** 等到这一下滚轮手势过去：下一个滚轮事件重新认归谁。 */
export function waitForNextWheelGesture(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, NEXT_GESTURE_MS));
}

export const TEST_GRID = { colPx: 30, rowPx: 40 } as const;

// 窗口按格子倒推：一屏的列和行加上画布区四周各半个缝就是整个窗口（没有顶栏、窄条、状态栏了，需求 0195、0196、0197）
const WORKBENCH_VIEWPORT = {
  width: VISIBLE_COLS * TEST_GRID.colPx + CARD_GAP,
  height: GRID_ROWS * TEST_GRID.rowPx + CARD_GAP,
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
      <WorkbenchProviders runtime={runtime} platform={NO_CAPABILITIES}>
        <WorkbenchShortcuts keyboard={MAC_KEYBOARD}>{children}</WorkbenchShortcuts>
      </WorkbenchProviders>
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
    /**
     * 外壳 JS 播的动画（新卡出现、放大还原、浮岛）按不按「减少动态效果」来：默认按（`reduced`），只淡入淡出、不缩放不位移，
     * 量位置、量大小的测试不用等动画播完；专门测动画的用例给 `full`。
     */
    readonly motion?: 'reduced' | 'full';
    /** 浮岛上的软件更新入口（需求 0227）；不给就没有更新按钮。 */
    readonly appUpdate?: AppUpdateEntry;
    /** 安全模式页要的动作（需求 0267）；不给就不画那一排按钮。 */
    readonly safeMode?: SafeModeActions;
  } = {},
): Promise<Rendered> {
  await page.viewport(WORKBENCH_VIEWPORT.width, WORKBENCH_VIEWPORT.height);
  if ((options.motion ?? 'reduced') === 'reduced') {
    onTestFinished(preferReducedMotion());
  }
  const runtime = options.runtime ?? (await startTestRuntime());
  const rendered = await renderIntoContainer(
    <Workbench
      runtime={runtime}
      locale={options.locale ?? 'zh-CN'}
      platform={options.platform ?? NO_CAPABILITIES}
      keyboard={options.keyboard ?? MAC_KEYBOARD}
      appUpdate={options.appUpdate}
      safeMode={options.safeMode}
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
 * 在当前画布上摆一张卡，正好占世界里 `rect` 那一块；返回卡片 id。画得出来的（在眼前）等界面上也摆好了才返回。
 */
export async function placeCard(
  runtime: WorkbenchRuntime,
  rect: WorldRect,
  cardTypeId: string = testNote.cardType.id,
): Promise<CardId> {
  const canvasId = activeCanvasIdOf(runtime);
  const { cardId } = await createCardOfType(runtime, { canvasId, cardTypeId, at: rect });
  await activeCanvasOf(runtime).dispatch('moveCard', { cardId, rect });
  if (document.querySelector(`[data-card-id="${cardId}"]`) !== null) {
    await expect.poll(() => cardElement(cardId).style.width).toBe(`${String(rect.w)}px`);
  }
  return cardId;
}

/** 画布上某张卡的元素。 */
export function cardElement(cardId: CardId): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-card-id="${cardId}"]`);
  if (element === null) {
    throw new Error(`界面上没有卡 ${cardId}`);
  }
  return element;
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

/** 某张卡在世界里占的那一块。 */
export function cardRectOf(runtime: WorkbenchRuntime, cardId: CardId): WorldRect {
  return cardStateOf(runtime, cardId).rect;
}

/** 当前画布的画布区。 */
// 量一块的角时往里缩这么多：浮岛离边 12，缩两倍正好落在停在那个角上的浮岛里（被盖住就点不到）
const CORNER_PROBE_INSET_PX = 24;

/** 这一块四个角往里缩一点、点下去落不到它里面（被浮岛、红绿灯那块之类盖住）的那几个角。 */
export function coveredCornersOf(region: Element): string[] {
  const { left, top, right, bottom } = region.getBoundingClientRect();
  const corners = {
    左上: { x: left + CORNER_PROBE_INSET_PX, y: top + CORNER_PROBE_INSET_PX },
    右上: { x: right - CORNER_PROBE_INSET_PX, y: top + CORNER_PROBE_INSET_PX },
    左下: { x: left + CORNER_PROBE_INSET_PX, y: bottom - CORNER_PROBE_INSET_PX },
    右下: { x: right - CORNER_PROBE_INSET_PX, y: bottom - CORNER_PROBE_INSET_PX },
  };
  return Object.entries(corners)
    .filter(([, point]) => {
      const hit = document.elementFromPoint(point.x, point.y);
      return hit === null || !region.contains(hit);
    })
    .map(([name]) => name);
}

export function canvasArea(): HTMLElement {
  const area = document.querySelector<HTMLElement>('[data-canvas-area]');
  if (area === null) {
    throw new Error('界面上没有画布');
  }
  return area;
}

/** 世界层此刻的 transform 换回镜头：界面上看到的就是它。 */
export function cameraOnScreen(): Camera {
  const world = document.querySelector<HTMLElement>('[data-canvas-world]');
  const matrix = new DOMMatrix(getComputedStyle(world ?? document.body).transform);
  // 加 0 把 -0 变成 0：镜头在原点时 transform 里写的是 -0
  return { x: -matrix.e / matrix.a + 0, y: -matrix.f / matrix.a + 0, zoom: matrix.a };
}

/** 世界里的一点此刻在窗口里的哪儿；`camera` 默认是新画布的镜头（原点、100%）。 */
export function clientPointOf(point: WorldPoint, camera: Camera = HOME_CAMERA): WorldPoint {
  const box = canvasArea().getBoundingClientRect();
  const inArea = screenPointOf(camera, point);
  return { x: box.left + inArea.x, y: box.top + inArea.y };
}

/** 壳子的一项本机偏好在 localStorage 里的键：测试先写好它，看工作台起来时读没读到。 */
export function shellPrefKey(key: string): string {
  return prefKeyOf(SHELL_PREFS_OWNER, key);
}

import {
  CARD_GAP,
  type Camera,
  type CanvasHandle,
  type CardState,
  type CreateBlankCardInput,
  HOME_CAMERA,
  screenPointOf,
  startWorkbench,
  VISIBLE_COLS,
  type WorkbenchRuntime,
  type WorldPoint,
  type WorldRect,
} from '@openatelier/client-core';
import {
  createChangeNotifier,
  defineCardType,
  defineComponent,
  defineModel,
  GRID_ROWS,
  settingsEntryContract,
  z,
  type CanvasId,
  type CardId,
  type Context,
  type Locale,
  type ModelHandleOf,
  type PixelRect,
  type TabId,
} from '@openatelier/sdk';
import { LocaleProvider, TextArea, useModelState, webView, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { expect } from 'vitest';
import { locators, page, type Locator } from 'vitest/browser';
import {
  MAC_KEYBOARD,
  NO_CAPABILITIES,
  renderIntoContainer,
  renderTestWorkbench,
  startTestKernel,
  testWorkbenchOptions,
  type RenderedElement,
  type TestWorkbenchView,
} from './kernel-page-testing.tsx';
import { WorkbenchShortcuts } from './shortcuts/workbench-shortcuts.tsx';
import { WorkbenchProviders } from './workbench-providers.tsx';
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

/**
 * 起一个连着假本机 host 的工作台，登记好便签卡片：假 host 和插件加载器在工作台之前就位（页面入口也是这个顺序），测试经
 * `pages.install` 装插件、经 `host` 改注册表。
 */
export async function startWorkbenchWithLocalHost() {
  const kernel = await startTestKernel();
  kernel.runtime.components.register(testNote.component);
  kernel.runtime.cardTypes.register(testNote.cardType);
  return kernel;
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

/** 画出来的工作台：运行时、放它的元素、卸掉它的函数。 */
interface Rendered extends RenderedElement {
  readonly runtime: WorkbenchRuntime;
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
  options: TestWorkbenchView & { readonly runtime?: WorkbenchRuntime } = {},
): Promise<Rendered> {
  await page.viewport(WORKBENCH_VIEWPORT.width, WORKBENCH_VIEWPORT.height);
  const runtime = options.runtime ?? (await startTestRuntime());
  const rendered = await renderTestWorkbench(runtime, options);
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

/** {@link provideTestSettings} 交回的：开关它、看壳子经设置入口找过它什么。 */
export interface TestSettings {
  toggle(): void;
  isOpen(): boolean;
  /** 壳子经设置入口发来的打开请求，按先后：`openPlugins`、`openPluginDetail <id>`、`installPlugin <id>`。 */
  readonly requests: readonly string[];
  /** 浮岛最近一次报的齿轮框；还没报过是 `null`。 */
  anchor(): PixelRect | null;
}

// 假设置挂进面板层用的身份：面板层只认挂的人是谁
const TEST_SETTINGS_ID = 'openatelier.test-settings';
const PANEL_LAYER = 'panel';
const REGION_ROLE = 'region';
const SETTINGS_LABEL = '设置';

/**
 * 假的设置（需求 0269）：设置已经是插件，壳子的测试用它担设置入口。开着时在面板层挂一块叫「设置」的区域（跟真设置一样盖住画布），
 * 从别处开到「插件」页签这几样只记下来、顺带打开。真设置的样子和行为在设置插件自己的测试里测。
 */
export function provideTestSettings(runtime: WorkbenchRuntime): TestSettings {
  const changes = createChangeNotifier();
  const requests: string[] = [];
  let anchor: PixelRect | null = null;
  let unmountPanel: (() => void) | undefined;
  const setOpen = (isOpen: boolean): void => {
    if (isOpen === (unmountPanel !== undefined)) {
      return;
    }
    if (isOpen) {
      unmountPanel = runtime.windowLayers.mount(PANEL_LAYER, TEST_SETTINGS_ID, () => (
        <div role={REGION_ROLE} aria-label={SETTINGS_LABEL} />
      ));
    } else {
      unmountPanel?.();
      unmountPanel = undefined;
    }
    changes.notify();
  };
  const openFromElsewhere = (request: string): Promise<void> => {
    requests.push(request);
    setOpen(true);
    return Promise.resolve();
  };
  runtime.shellServices.provide(settingsEntryContract, {
    isOpen: () => unmountPanel !== undefined,
    subscribe: (listener) => changes.subscribe(listener),
    toggle: () => setOpen(unmountPanel === undefined),
    close: () => setOpen(false),
    badge: () => null,
    subscribeBadge: () => () => undefined,
    openPlugins: () => openFromElsewhere('openPlugins'),
    openPluginDetail: (pluginId) => openFromElsewhere(`openPluginDetail ${pluginId}`),
    installPlugin: (pluginId) => openFromElsewhere(`installPlugin ${pluginId}`),
    reportAnchor: (box) => {
      anchor = box;
    },
  });
  return {
    toggle: () => setOpen(unmountPanel === undefined),
    isOpen: () => unmountPanel !== undefined,
    requests,
    anchor: () => anchor,
  };
}

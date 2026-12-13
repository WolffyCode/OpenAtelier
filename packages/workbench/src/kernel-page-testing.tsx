import { prefKeyOf, SHELL_PREFS_OWNER } from './prefs.ts';
import {
  AppearanceRuntimeService,
  createClientRoot,
  createMemoryPage,
  PluginTable,
  startWorkbench,
  type AppUpdateEntry,
  type ColorSchemeSource,
  type PluginTestApis,
  type StoragePlatform,
  type WorkbenchOptions,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import {
  createTestLocalHost,
  createTestPageLoader,
  TEST_APP,
} from '@openatelier/client-core/testing';
import type { UiGroup } from '@openatelier/protocol';
import type {
  AppInfo,
  ConfigStore,
  KeyboardSettings,
  Locale,
  PlatformCapabilities,
} from '@openatelier/sdk';
import { preferReducedMotion } from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { onTestFinished } from 'vitest';
import { captureDocumentFocus } from './focus-return.ts';
import { liveKeyboard, liveLocale } from './live-settings.ts';
import { LiveWorkbench } from './live-workbench.tsx';
import type { SafeModeActions } from './safe-mode/safe-mode-actions.ts';
import { Workbench } from './workbench.tsx';

// 内核页面的测试夹具（需求 0284）：起工作台运行时、连一台假本机 host、起插件加载器、把整个工作台画出来、用例结束收掉。workbench 自己
// 的单测和 @openatelier/testkit/page（系统插件的单测）共用这一份；子路径 @openatelier/workbench/testing，只给测试用

/** 测试里的平台：什么能力都没有。 */
export const NO_CAPABILITIES: PlatformCapabilities = { has: () => false };
/** 测试里的系统固定是深色，不跟着跑测试的这台机器。 */
const DARK_SYSTEM: ColorSchemeSource = { current: () => 'dark', subscribe: () => () => {} };
/** 测试里的键盘：按 Mac 认、没改过键。 */
export const MAC_KEYBOARD: KeyboardSettings = { platform: 'mac', overrides: {} };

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

/**
 * 工作台测试用的启动参数：每次一个新的根上下文；存储默认用一份新的内存版（写入要手动推进调度，
 * 大多数界面测试不看存储），要测存储的界面时传进自己的。
 */
export function testWorkbenchOptions(
  platform: StoragePlatform = createMemoryPage().platform,
  app: AppInfo = TEST_APP,
): WorkbenchOptions {
  return {
    root: createClientRoot(),
    pluginTable: new PluginTable(),
    firstCanvas: { name: '画布 1', icon: 'code' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'alert' },
    platform,
    app,
    isUserGesture: () => isInTestGesture,
    captureFocus: captureDocumentFocus,
  };
}

export { createFakeAppUpdate, type FakeAppUpdate } from './app-update/app-update-testing.ts';

/** {@link startTestKernel} 的选项。 */
export interface TestKernelOptions {
  /** 存储；不给是一份新的内存版。 */
  readonly platform?: StoragePlatform;
  /** 假本机 host 握手时发的界面系统插件版本组：系统插件要担角色时给。 */
  readonly uiGroup?: UiGroup;
  /** 插件经 `ctx.testing` 交测试接口的表；不给插件拿到的 `ctx.testing` 是 `undefined`。 */
  readonly testing?: PluginTestApis;
  /** 根上的配置（`ctx.config`）：内核的配置门面转给它，外观（`ctx.appearance`）照它算；不给就都没有，门面读默认值。 */
  readonly config?: ConfigStore;
  /** `ctx.app`：软件的版本、键盘平台；不给是测试用的那份。 */
  readonly app?: AppInfo;
  /** 软件更新入口（需求 0291）：浮岛和门面 `client-app-update` 读它；不给就没有软件更新。 */
  readonly appUpdate?: AppUpdateEntry;
}

/**
 * 起一个连着假本机 host 的工作台运行时：假 host 和插件加载器在工作台之前就位（页面入口也是这个顺序），测试经 `pages.install`
 * 装插件、经 `host` 改注册表。
 */
export async function startTestKernel(options: TestKernelOptions = {}) {
  const workbenchOptions = testWorkbenchOptions(options.platform, options.app);
  const { root, pluginTable } = workbenchOptions;
  if (options.config !== undefined) {
    root.provide('config', options.config);
  }
  const host = createTestLocalHost({
    root,
    ...(options.uiGroup === undefined ? {} : { uiGroup: options.uiGroup }),
  });
  const pages = createTestPageLoader({
    root,
    pluginTable,
    host,
    ...(options.testing === undefined ? {} : { testing: options.testing }),
  });
  // 版本组里各角色还在不在起，跟页面入口一样交给工作台（需求 0269）
  const runtime = await startWorkbench({
    ...workbenchOptions,
    uiRoles: pages.uiRoles,
    appUpdate: options.appUpdate,
  });
  const appearance =
    options.config === undefined
      ? undefined
      : new AppearanceRuntimeService(root, {
          config: options.config,
          themes: runtime.themes,
          colorScheme: DARK_SYSTEM,
        });
  return { options: workbenchOptions, host, pages, runtime, appearance };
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

/** 画出来的一段界面：放它的元素和卸掉它的函数。 */
export interface RenderedElement {
  readonly container: HTMLElement;
  readonly unmount: () => Promise<void>;
}

/** 把一段界面画进一个新的元素里（高 600 像素）。 */
export async function renderIntoContainer(element: ReactNode): Promise<RenderedElement> {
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

/** {@link renderTestWorkbench} 的选项。 */
export interface TestWorkbenchView {
  readonly locale?: Locale;
  readonly platform?: PlatformCapabilities;
  readonly keyboard?: KeyboardSettings;
  /**
   * 外壳 JS 播的动画（新卡出现、放大还原、浮岛）按不按「减少动态效果」来：默认按（`reduced`），只淡入淡出、不缩放不位移，
   * 量位置、量大小的测试不用等动画播完；专门测动画的用例给 `full`。
   */
  readonly motion?: 'reduced' | 'full';
  /** 安全模式页要的动作（需求 0267）；不给就不画那一排按钮。 */
  readonly safeMode?: SafeModeActions;
}

/** 把整个工作台画出来；这条测试结束时卸掉界面、关掉运行时。 */
export function renderTestWorkbench(
  runtime: WorkbenchRuntime,
  view: TestWorkbenchView = {},
): Promise<RenderedElement> {
  return mountTestWorkbench(
    runtime,
    view.motion,
    <Workbench
      runtime={runtime}
      locale={view.locale ?? 'zh-CN'}
      platform={view.platform ?? NO_CAPABILITIES}
      keyboard={view.keyboard ?? MAC_KEYBOARD}
      safeMode={view.safeMode}
    />,
  );
}

/** {@link renderLiveTestWorkbench} 的选项：跟 {@link TestWorkbenchView} 一样，只是语言、快捷键不写死，跟着配置变。 */
export interface LiveTestWorkbenchView extends Omit<TestWorkbenchView, 'locale' | 'keyboard'> {
  /** 系统的语言（页面入口里是 `navigator.language`）：配置里没选语言时跟它；不给是中文。 */
  readonly systemLanguage?: string;
}

/**
 * 跟页面入口一样把整个工作台画出来：界面语言、改过的快捷键跟着 `config` 变（需求 0052），键盘按 Mac 认；这条测试结束时卸掉界面、
 * 关掉运行时。
 */
export function renderLiveTestWorkbench(
  runtime: WorkbenchRuntime,
  config: ConfigStore,
  view: LiveTestWorkbenchView = {},
): Promise<RenderedElement> {
  return mountTestWorkbench(
    runtime,
    view.motion,
    <LiveWorkbench
      runtime={runtime}
      locale={liveLocale(config, view.systemLanguage ?? 'zh-CN')}
      platform={view.platform ?? NO_CAPABILITIES}
      keyboard={liveKeyboard(config, MAC_KEYBOARD.platform)}
      safeMode={view.safeMode}
    />,
  );
}

async function mountTestWorkbench(
  runtime: WorkbenchRuntime,
  motion: TestWorkbenchView['motion'],
  workbench: ReactNode,
): Promise<RenderedElement> {
  if ((motion ?? 'reduced') === 'reduced') {
    onTestFinished(preferReducedMotion());
  }
  const rendered = await renderIntoContainer(workbench);
  onTestFinished(async () => {
    // 用例停在拖动半路就结束的，拖动会话还在 window 上听着、body 上还标着正在拖：取消掉，不带进下一条用例
    window.dispatchEvent(new PointerEvent('pointercancel'));
    await rendered.unmount();
    await runtime.dispose();
  });
  return rendered;
}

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

/** 壳子的一项本机偏好在 localStorage 里的键：测试先写好它，看工作台起来时读没读到。 */
export function shellPrefKey(key: string): string {
  return prefKeyOf(SHELL_PREFS_OWNER, key);
}

// 装成 Mac 客户端不全屏的样子：设置插件的测试量面板让开红绿灯那一条也要用（需求 0269）
export { stubDesktopWindow } from './window-chrome/window-chrome-testing.ts';

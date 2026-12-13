// 端到端的测试 host（需求 0266）：每条用例一台，插件仓里放着整次运行开头打好的界面系统插件包；页面像 Mac 客户端那样，脚本跑之前
// 就拿到本机 host，整页重载、同一个上下文里新开的页面照样连着它
import { PLUGIN_FILES_PATH } from '@openatelier/sdk';
import { test as base, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import type { HostProcess } from '../node/host-process.ts';
import { startHostWithPlugins, type PlacedPluginRequest } from '../node/plugin-fixtures.ts';
import { type UiSystemPluginsOfRun, uiSystemPluginsOfRun } from '../node/ui-system-plugins.ts';

// 只挂示例服务的测试入口：插件都从插件仓读
const HOST_ENTRY = new URL('../../../../apps/host/src/testing/example-host.ts', import.meta.url);
/** 页面问「这一刻插的是哪台 host」的绑定名，跟下面 `declare global` 里的一致。 */
const LOCAL_HOST_BINDING = 'openatelierTestLocalHost';
/** Mac 客户端的 preload 放本机 host 来源的全局名（apps/web 的 desktop-bridge.ts）。 */
const LOCAL_HOST_GLOBAL = 'openatelierLocalHost';
/** 转不过去时页面看到的错，跟浏览器连不上 host 一样。 */
const CONNECTION_REFUSED = 'connectionrefused';

/** 页面连本机 host 要的：地址和窗口凭据。 */
interface LocalHostEndpoint {
  readonly address: string;
  readonly credential: string;
}

/** 一个浏览器上下文这一刻插着哪台 host；没插是 `undefined`。 */
interface PluggedHost {
  endpoint: LocalHostEndpoint | undefined;
}

const pluggedHosts = new WeakMap<BrowserContext, PluggedHost>();

declare global {
  /** 测试插进浏览器上下文的绑定：问这一刻插的是哪台 host，没插是 `null`（{@link plugLocalHost}）。 */
  var openatelierTestLocalHost: (() => Promise<LocalHostEndpoint | null>) | undefined;
}

/**
 * 把页面同源的一个 `/plugins/…` 请求原样转给 host：路径不解码、不改写，由 host 按段解码（需求 0242）。
 *
 * 转不过去（连不上、连接被断：host 已经停了，或者页面整页重载把请求断了）时，跟浏览器直接连不上 host 一样，让这个请求以
 * 连不上失败，不把错往外抛（0271 一审 M1）。往外抛的话，Playwright 把路由处理器里的错算成用例挂：断言都过了、`host.stop()`
 * 以后页面才来要的文件（设置插件晚一点加载的 `page.css`）会让用例挂掉。这样处理不藏真问题：页面拿到的是网络错误，靠这个
 * 文件的界面画不出来，用例里该挂的断言照样挂；host 回的错误状态（404、500）照原样交给页面，不在这里。
 */
async function forwardToHost(route: Route, hostAddress: string): Promise<void> {
  const { pathname, search } = new URL(route.request().url());
  const hostOrigin = `http://${new URL(hostAddress).host}`;
  let response: Awaited<ReturnType<Route['fetch']>>;
  try {
    response = await route.fetch({ url: `${hostOrigin}${pathname}${search}` });
  } catch {
    // 转不过去只能是连接层面的（host 停了、请求被页面重载断了）：照连不上交给页面，见上面的说明
    await route.abort(CONNECTION_REFUSED);
    return;
  }
  await route.fulfill({ response });
}

/**
 * 把页面同源的 `/plugins/…` 原样转给这台 host（需求 0242，方案第 2.10 节）：页面一律从自己的源取本机 host 上插件的前端部分，
 * 测试构建的页面由测试服务器提供，插件文件在这条用例的 host 那里。只给不插本机 host、只验转发的用例用。
 */
export async function routePluginFiles(page: Page, host: Pick<HostProcess, 'url'>): Promise<void> {
  await page.route(
    (url) => url.pathname.startsWith(PLUGIN_FILES_PATH),
    (route) => forwardToHost(route, host.url),
  );
}

// 上下文里第一次插 host 时装：页面脚本跑之前放好本机 host 来源，它经绑定问测试这一刻插的是哪台；插件文件转给这一刻插的那台
async function installLocalHostSource(context: BrowserContext): Promise<PluggedHost> {
  const plugged: PluggedHost = { endpoint: undefined };
  pluggedHosts.set(context, plugged);
  await context.exposeBinding(LOCAL_HOST_BINDING, () => plugged.endpoint ?? null);
  await context.addInitScript((globalName) => {
    Reflect.set(globalThis, globalName, {
      // 没插 host 就一直不给：页面跟没有本机 host 一样
      current: async () =>
        (await globalThis.openatelierTestLocalHost?.()) ?? new Promise<never>(() => undefined),
      onChange: () => () => undefined,
    });
  }, LOCAL_HOST_GLOBAL);
  await context.route(
    (url) => url.pathname.startsWith(PLUGIN_FILES_PATH),
    async (route) => {
      if (plugged.endpoint === undefined) {
        await route.abort();
        return;
      }
      await forwardToHost(route, plugged.endpoint.address);
    },
  );
  return plugged;
}

/**
 * 把 host 插进这个浏览器上下文：之后在里面打开、重载的页面，一起来就把它当本机 host（跟 Mac 客户端 preload 给的一样）。
 * 再插一台就换成新的。
 */
export async function plugLocalHost(context: BrowserContext, host: HostProcess): Promise<void> {
  const plugged = pluggedHosts.get(context) ?? (await installLocalHostSource(context));
  plugged.endpoint = { address: host.url, credential: host.credential };
}

/** 页面插着 host 时，等它的本机 host 连上；没插就不等。页面起好以后、动手之前调，用例看到的跟连着 host 的 Mac 客户端一样。 */
export async function expectPluggedHostOnline(page: Page): Promise<void> {
  if (pluggedHosts.get(page.context())?.endpoint === undefined) {
    return;
  }
  await expect
    .poll(() =>
      page.evaluate(
        () => globalThis.openatelierTest?.hosts.list().find((info) => info.isLocal)?.state,
      ),
    )
    .toBe('online');
}

/** 拔掉：之后打开、重载的页面没有本机 host（验「还没连上后台」）。 */
export function unplugLocalHost(context: BrowserContext): void {
  const plugged = pluggedHosts.get(context);
  if (plugged !== undefined) {
    plugged.endpoint = undefined;
  }
}

/** {@link startTestHost} 的选项。 */
export interface TestHostOptions {
  /** 用例自己再要的插件：照旧现打（见 `startHostWithPlugins`）。 */
  readonly plugins?: readonly (string | PlacedPluginRequest)[];
  /** 给了就按 beta 版本起、总清单从这个假市场拉。 */
  readonly market?: { readonly baseUrl: string };
  /** 数据目录：不给就建临时的、停的时候删；给了就用它、不删。 */
  readonly home?: string;
  /** 放不放整次运行打好的界面系统插件包，默认放；用假的界面系统插件担角色的用例不放，免得跟真的撞。 */
  readonly shouldPlaceUiSystemPlugins?: boolean;
  /** 以安全模式起：只起系统插件（需求 0267）。 */
  readonly isSafeMode?: boolean;
  /**
   * 种子目录（需求 0283）：host 当它是安装包带的插件包，接假市场也不删它们，版本组要它们担的角色。不给时，放整次运行的界面系统
   * 插件包就带这次运行的那份种子，不放就不带。
   */
  readonly seedsDirectory?: string;
}

/** 不放整次运行的界面系统插件包时：没有包，也不带种子。 */
const WITHOUT_RUN_PLUGINS: UiSystemPluginsOfRun = { packages: [], seedsDirectory: undefined };

// host 认的安全模式开关：名字和值照 apps/host 的 environment.ts（SAFE_MODE_VARIABLE、SAFE_MODE_ON），testkit 不能依赖 apps/host
const SAFE_MODE_ENVIRONMENT = { OPENATELIER_SAFE_MODE: '1' };

/**
 * 起一台端到端用的测试 host：插件仓里放着整次运行开头打好的界面系统插件包、带着它们的种子，再加用例自己要的插件。页面要连的 host 都从这里起，
 * 画布、侧边栏、设置搬成插件以后照样有。
 * @throws host 没起来、打包放包没成时
 */
export async function startTestHost(options: TestHostOptions = {}): Promise<HostProcess> {
  const { plugins = [], market, home, shouldPlaceUiSystemPlugins = true, isSafeMode } = options;
  const run = shouldPlaceUiSystemPlugins ? await uiSystemPluginsOfRun() : WITHOUT_RUN_PLUGINS;
  const seedsDirectory = options.seedsDirectory ?? run.seedsDirectory;
  return startHostWithPlugins({
    entry: HOST_ENTRY,
    plugins,
    packages: run.packages,
    ...(seedsDirectory === undefined ? {} : { seedsDirectory }),
    ...(isSafeMode === true ? { env: SAFE_MODE_ENVIRONMENT } : {}),
    ...(market === undefined ? {} : { market }),
    ...(home === undefined ? {} : { home }),
  });
}

/**
 * 带测试 host 的 `test`：每条用例起一台、插进这条用例的浏览器上下文，跑完停掉。`test.use({ testHostPlugins })` 给这组用例的
 * host 再加插件。
 */
export const test = base.extend<{
  testHostPlugins: readonly (string | PlacedPluginRequest)[];
  testHost: HostProcess;
}>({
  testHostPlugins: [[], { option: true }],
  testHost: [
    async ({ context, testHostPlugins }, use) => {
      const host = await startTestHost({ plugins: testHostPlugins });
      try {
        await plugLocalHost(context, host);
      } catch (error) {
        await host.stop();
        throw error;
      }
      // 用例挂了 Playwright 也照样往下收尾
      await use(host);
      // 用例刚 goto 完就结束时，页面还在经路由从 host 取插件文件：先撤路由（不等半路的、不报它们的错），再停 host。不然转发半路
      // 被掐断（route.fetch: aborted）算成用例失败
      await context.unrouteAll({ behavior: 'ignoreErrors' });
      await host.stop();
    },
    { auto: true },
  ],
});

export { expect } from '@playwright/test';

// 演示卡端到端共用（需求 0255）：签了名的演示服务、演示卡现打成包放进真实 host 的插件仓，页面连上它，从宫格建卡、发回声
import { WITHOUT_SCROLLING } from '@openatelier/testkit/e2e';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEMO_CARD_V2,
  DEMO_SERVICE_V2,
  packPluginFixture,
  PLUGIN_SOURCES,
  startHostWithPlugins,
  startPluginMarket,
  TEST_SIGNING_KEY_PEM,
  type HostProcess,
  type PlacedPluginRequest,
  type PluginMarket,
} from '@openatelier/testkit/node';
import { expect, type Page } from '@playwright/test';
import { WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import { openPluginControl, type PluginControl } from './plugin-control.ts';

// 只挂示例服务的测试入口：插件都从插件仓读
const HOST_ENTRY = new URL('../../../apps/host/src/testing/example-host.ts', import.meta.url);
/** 每个包都要构建、跑一遍记录子进程，再起真实进程。 */
export const TEST_TIMEOUT_MS = 240_000;
export const V1 = '0.1.0-beta';
export const V2 = '0.2.0-beta';
export const DEMO_CARD = 'openatelier.demo-card';
const DEMO_CARD_PAGE_FILE = new RegExp(`/plugins/${DEMO_CARD}/[^/]+/~\\d+/page\\.js`);
export const SERVICE_V1: PlacedPluginRequest = {
  source: PLUGIN_SOURCES.demoService,
  version: V1,
  isSigned: true,
};
export const CARD_V1: PlacedPluginRequest = {
  source: PLUGIN_SOURCES.demoCard,
  version: V1,
  isSigned: true,
};
export const DEMO_SERVICE = 'openatelier.demo-service';
export const SERVICE_V2: PlacedPluginRequest = {
  ...SERVICE_V1,
  version: V2,
  overlay: DEMO_SERVICE_V2,
};
export const CARD_V2: PlacedPluginRequest = { ...CARD_V1, version: V2, overlay: DEMO_CARD_V2 };
export const AT = { x: 200, y: 200 };
const SCRIPT_RESOURCE = 'script';

/** {@link withDemoHost} 的选项：从哪个假市场拉总清单、数据目录放哪（不给就建一个临时的）。 */
interface DemoHostOptions {
  readonly market?: { readonly baseUrl: string };
  readonly home?: string;
}

/** 起一台插件仓里放好这几个插件的 host（给了假市场就从它拉总清单），跑完 `work` 停掉。 */
export async function withDemoHost(
  plugins: readonly PlacedPluginRequest[],
  work: (host: HostProcess) => Promise<void>,
  options: DemoHostOptions = {},
): Promise<void> {
  const { market, home } = options;
  const host = await startHostWithPlugins({
    entry: HOST_ENTRY,
    plugins,
    ...(market === undefined ? {} : { market }),
    ...(home === undefined ? {} : { home }),
  });
  try {
    await work(host);
  } finally {
    await host.stop();
  }
}

/** 发到假市场的一个插件：现打成包（用测试钥匙签）再发。 */
export type PublishedDemo = PlacedPluginRequest & { readonly id: string };

/** {@link withDemoMarket} 交给 `work` 的：host、管插件的客户端、再发一批包（连同新的总清单）、关掉假市场（之后连不上）。 */
export interface DemoMarket {
  readonly host: HostProcess;
  readonly control: PluginControl;
  readonly publish: (plugins: readonly PublishedDemo[]) => Promise<void>;
  readonly goOffline: () => Promise<void>;
}

/**
 * 插件仓里放好 `placed`、假市场上发好 `published`（id 和现打的包），起 host 连上假市场，跑完 `work` 收掉（需求 0255、0257）。
 */
export async function withDemoMarket(
  setup: {
    readonly placed: readonly PlacedPluginRequest[];
    readonly published: readonly PublishedDemo[];
  },
  work: (market: DemoMarket) => Promise<void>,
): Promise<void> {
  const packages = await mkdtemp(join(tmpdir(), 'oa-e2e-market-'));
  let market: PluginMarket | undefined;
  try {
    const started = await startPluginMarket();
    market = started;
    const publish = async (plugins: readonly PublishedDemo[]): Promise<void> => {
      const published = [];
      for (const plugin of plugins) {
        const packed = await packPluginFixture({
          source: plugin.source,
          version: plugin.version ?? V2,
          outDirectory: join(packages, `${plugin.id}-${plugin.version ?? V2}`),
          ...(plugin.overlay === undefined ? {} : { overlay: plugin.overlay }),
          signingKeyPem: TEST_SIGNING_KEY_PEM,
        });
        published.push({ id: plugin.id, file: packed.file });
      }
      await started.publish(published);
    };
    await publish(setup.published);
    // 关掉以后收尾就不用再关
    const goOffline = async (): Promise<void> => {
      market = undefined;
      await started.close();
    };
    await withDemoHost(
      setup.placed,
      async (host) => {
        const control = await openPluginControl(host);
        try {
          await work({ host, control, publish, goOffline });
        } finally {
          control.close();
        }
      },
      { market: started },
    );
  } finally {
    await market?.close();
    await rm(packages, { recursive: true, force: true });
  }
}

/** 数这个窗口 import 了几次演示卡的前端部分（加载器先 fetch 一次看取不取得到，那一次不算）。 */
export function recordDemoCardPageFiles(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    const isImport = request.resourceType() === SCRIPT_RESOURCE;
    if (isImport && DEMO_CARD_PAGE_FILE.test(request.url())) {
      count += 1;
    }
  });
  return () => count;
}

/** 右键新增一张空白卡，在宫格里选这种卡片，等模型建好，回卡的 id。 */
export async function createDemoCard(page: Page, title = '演示卡'): Promise<string> {
  const workbench = new WorkbenchPage(page);
  const cardId = await workbench.createBlankCardByRightClick(AT);
  await workbench.chooseCardType(cardId, title);
  // 选了以后插件要先起：「正在启动」也算选好了，等模型真的建好再往下
  const { activeTabId } = await workbench.cardState(cardId);
  await expect.poll(() => workbench.tabState(activeTabId)).toBeDefined();
  return cardId;
}

/** 在演示卡上发一句，等回声回来。 */
export async function sendEcho(page: Page, cardId: string, text: string): Promise<void> {
  const workbench = new WorkbenchPage(page);
  const card = workbench.card(cardId);
  await workbench.fillWithoutScrolling(card.getByRole('textbox', { name: '要发的字' }), text);
  await card.getByRole('button', { name: '发送' }).click(WITHOUT_SCROLLING);
  await expect(card.getByText(`回来的：${text}`)).toBeVisible();
}

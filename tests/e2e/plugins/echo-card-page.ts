// 回声卡端到端共用（需求 0255）：签了名的回声服务、回声卡现打成包放进真实 host 的插件仓，页面连上它，从宫格建卡、发回声
import { startTestHost, WITHOUT_SCROLLING } from '@openatelier/testkit/e2e';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ECHO_CARD_V2,
  ECHO_SERVICE_V2,
  packPluginFixture,
  PLUGIN_SOURCES,
  startPluginMarket,
  TEST_SIGNING_KEY_PEM,
  type HostProcess,
  type PlacedPluginRequest,
  type PluginMarket,
} from '@openatelier/testkit/node';
import { expect, type Page } from '@playwright/test';
import { WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import { openPluginControl, type PluginControl } from './plugin-control.ts';

/** 每个包都要构建、跑一遍记录子进程，再起真实进程。 */
export const TEST_TIMEOUT_MS = 240_000;
export const V1 = '0.1.0-beta';
export const V2 = '0.2.0-beta';
export const ECHO_CARD = 'openatelier.test-echo-card';
export const SERVICE_V1: PlacedPluginRequest = {
  source: PLUGIN_SOURCES.echoService,
  version: V1,
  isSigned: true,
};
export const CARD_V1: PlacedPluginRequest = {
  source: PLUGIN_SOURCES.echoCard,
  version: V1,
  isSigned: true,
};
export const ECHO_SERVICE = 'openatelier.test-echo';
export const SERVICE_V2: PlacedPluginRequest = {
  ...SERVICE_V1,
  version: V2,
  overlay: ECHO_SERVICE_V2,
};
export const CARD_V2: PlacedPluginRequest = { ...CARD_V1, version: V2, overlay: ECHO_CARD_V2 };
export const AT = { x: 200, y: 200 };

/** {@link withEchoHost} 的选项：从哪个假市场拉总清单、数据目录放哪（不给就建一个临时的）。 */
interface EchoHostOptions {
  readonly market?: { readonly baseUrl: string };
  readonly home?: string;
}

/** 起一台插件仓里放好这几个插件的 host（给了假市场就从它拉总清单），跑完 `work` 停掉。 */
export async function withEchoHost(
  plugins: readonly PlacedPluginRequest[],
  work: (host: HostProcess) => Promise<void>,
  options: EchoHostOptions = {},
): Promise<void> {
  const { market, home } = options;
  const host = await startTestHost({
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
export type PublishedPlugin = PlacedPluginRequest & { readonly id: string };

/** {@link withEchoMarket} 交给 `work` 的：host、管插件的客户端、再发一批包（连同新的总清单）、关掉假市场（之后连不上）。 */
export interface EchoMarket {
  readonly host: HostProcess;
  readonly control: PluginControl;
  readonly publish: (plugins: readonly PublishedPlugin[]) => Promise<void>;
  readonly goOffline: () => Promise<void>;
}

/**
 * 插件仓里放好 `placed`、假市场上发好 `published`（id 和现打的包），起 host 连上假市场，跑完 `work` 收掉（需求 0255、0257）。
 */
export async function withEchoMarket(
  setup: {
    readonly placed: readonly PlacedPluginRequest[];
    readonly published: readonly PublishedPlugin[];
  },
  work: (market: EchoMarket) => Promise<void>,
): Promise<void> {
  const packages = await mkdtemp(join(tmpdir(), 'oa-e2e-market-'));
  let market: PluginMarket | undefined;
  try {
    const started = await startPluginMarket();
    market = started;
    const publish = async (plugins: readonly PublishedPlugin[]): Promise<void> => {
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
    await withEchoHost(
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

/** 右键新增一张空白卡，在宫格里选这种卡片，等模型建好，回卡的 id。 */
export async function createEchoCard(page: Page, title = '回声卡'): Promise<string> {
  const workbench = new WorkbenchPage(page);
  const cardId = await workbench.createBlankCardByRightClick(AT);
  await workbench.chooseCardType(cardId, title);
  // 选了以后插件要先起：「正在启动」也算选好了，等模型真的建好再往下
  const { activeTabId } = await workbench.cardState(cardId);
  await expect.poll(() => workbench.tabState(activeTabId)).toBeDefined();
  return cardId;
}

/** 在回声卡上发一句，等回声回来。 */
export async function sendEcho(page: Page, cardId: string, text: string): Promise<void> {
  const workbench = new WorkbenchPage(page);
  const card = workbench.card(cardId);
  await workbench.fillWithoutScrolling(card.getByRole('textbox', { name: '要发的字' }), text);
  await card.getByRole('button', { name: '发送' }).click(WITHOUT_SCROLLING);
  await expect(card.getByText(`回来的：${text}`)).toBeVisible();
}

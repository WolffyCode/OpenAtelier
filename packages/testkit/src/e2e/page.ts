// 端到端（Playwright 那一侧）几个插件都要的帮手（需求 0148）。插件自己的端到端只能按包名导入，tests/e2e 下的帮手用不到，
// 所以放在 testkit；只给浏览器端到端用，不进单测
import type { NewTab } from '@openatelier/client-core';
import { PLUGIN_FILES_PATH, z } from '@openatelier/sdk';
import { expect, type Page } from '@playwright/test';
import type { HostProcess } from '../node/index.ts';

/** 点、悬停、拖时不让 Playwright 为了露出元素自己滚画布（docs/testing.md「测试纪律」）。 */
export const WITHOUT_SCROLLING = { scroll: 'none' } as const;

/** 卡占几列、几行。 */
export interface CardSize {
  readonly w: number;
  readonly h: number;
}

/** 画布上建出来的一张卡和它的页签。 */
export interface CreatedCard {
  readonly cardId: string;
  readonly tabId: string;
}

const createdCardSchema = z.object({ cardId: z.string(), tabId: z.string() });

/**
 * 把页面同源的 `/plugins/…` 原样转给这台 host（需求 0242，方案第 2.10 节）：页面一律从自己的源取本机 host 上插件的前端部分，
 * 测试构建的页面由测试服务器提供，插件文件在这条用例的 host 那里。路径不解码、不改写，由 host 按段解码。
 */
export async function routePluginFiles(page: Page, host: Pick<HostProcess, 'url'>): Promise<void> {
  const hostOrigin = `http://${new URL(host.url).host}`;
  await page.route(
    (url) => url.pathname.startsWith(PLUGIN_FILES_PATH),
    async (route) => {
      const { pathname, search } = new URL(route.request().url());
      await route.fulfill({
        response: await route.fetch({ url: `${hostOrigin}${pathname}${search}` }),
      });
    },
  );
}

// 测试构建的页面带上它就一个夹具插件都不编进来（apps/web 的 testing.ts，需求 0260）
const WITHOUT_FIXTURES_PATH = '/?fixtures=none';

/**
 * 打开测试构建的页面，把 host 当本机 host 接进来（插件文件转给它），等它在线；返回 host 报的 hostId。`hasFixtures: false` 时页面
 * 不编进夹具插件，插件只有这台 host 上装着的（验「一个插件都没有」时用）。
 */
export async function connectHost(
  page: Page,
  host: HostProcess,
  options: { readonly hasFixtures?: boolean } = {},
): Promise<string> {
  await routePluginFiles(page, host);
  await page.goto(options.hasFixtures === false ? WITHOUT_FIXTURES_PATH : '/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  const endpoint = { address: host.url, credential: host.credential, isLocal: true };
  await page.evaluate((given) => globalThis.openatelierTest?.hosts.add(given), endpoint);
  await expect
    .poll(() => page.evaluate(() => globalThis.openatelierTest?.hosts.list()[0]?.state))
    .toBe('online');
  return host.hostId;
}

/** 经测试钩子在眼前这一屏找空位开一张卡，第一个页签是 `tab`：空白页签，或者装着某个组件的内容页签。 */
export async function createCard(page: Page, tab: NewTab, size: CardSize): Promise<CreatedCard> {
  // 页签参数是递归的 JSON 类型，直接交给 evaluate 会让它推参数类型推到太深；命令自己的 schema 会再校验
  const input: Readonly<Record<string, unknown>> = { tab, size };
  const created = await page.evaluate((given) => {
    const hook = globalThis.openatelierTest;
    return hook?.dispatchCanvas('createCard', { ...given, view: hook.canvasView() });
  }, input);
  return createdCardSchema.parse(created);
}

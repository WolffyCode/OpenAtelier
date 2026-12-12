// 端到端（Playwright 那一侧）几个插件都要的帮手（需求 0148）。插件自己的端到端只能按包名导入，tests/e2e 下的帮手用不到，
// 所以放在 testkit；只给浏览器端到端用，不进单测
import type { NewTab } from '@openatelier/client-core';
import { z } from '@openatelier/sdk';
import { expect, type Page } from '@playwright/test';
import type { HostProcess } from '../node/index.ts';
import { expectPluggedHostOnline, plugLocalHost } from './test-host.ts';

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

// 测试构建的页面带上它就一个夹具插件都不编进来（apps/web 的 testing.ts，需求 0260）
const WITHOUT_FIXTURES_PATH = '/?fixtures=none';

/**
 * 把 host 当本机 host 插进这个页面的浏览器上下文（{@link plugLocalHost}，页面一起来就连着它、重载以后照样在），打开测试构建的
 * 页面，等它在线；返回 host 报的 hostId。`hasFixtures: false` 时页面不编进夹具插件，插件只有这台 host 上装着的（验「一个插件都没有」
 * 时用）。
 */
export async function connectHost(
  page: Page,
  host: HostProcess,
  options: { readonly hasFixtures?: boolean } = {},
): Promise<string> {
  await plugLocalHost(page.context(), host);
  await page.goto(options.hasFixtures === false ? WITHOUT_FIXTURES_PATH : '/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expectPluggedHostOnline(page);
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

// 页面里跑界面系统插件（需求 0265，验收 V3、V4、V37、V38、V39）：三个假界面系统插件签上测试钥匙放进测试 host 的插件仓，页面像
// Mac 客户端那样从 preload 拿本机 host（整页重载以后自己连回去，需求 0266），只从页面上看结果
import { createCard, plugLocalHost, startTestHost } from '@openatelier/testkit/e2e';
import {
  UI_ROLE_LABELS,
  uiRolePlugin,
  uiRolePluginId,
  type HostProcess,
  type PlacedPluginRequest,
} from '@openatelier/testkit/node';
import { expect, test, type Page } from '@playwright/test';
import { CARDS, WorkbenchPage } from '../canvas-shell/workbench-page.ts';

const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';
/** 打包、起 host、重载几次：一条用例要的时间。 */
const TEST_TIMEOUT_MS = 240_000;
const SIDEBAR_DELAY_MS = 3000;
// 比内核等的 10 秒长一点
const TOO_LATE_MS = 11_000;
// 内核让提示停 1.5 秒再重载：等过它，看页面重载了没有
const PAST_RELOAD_NOTICE_MS = 2500;
const NOT_RELOADED = 'openatelierNotReloaded';
const BREAK_QUERY = 'break-canvas';
const NOTE_SIZE = { w: 6, h: 4 };
const DRAFT = '重载前打的字';

test.describe.configure({ timeout: TEST_TIMEOUT_MS });
// 断言按中文文案找：浏览器语言定成中文
test.use({ locale: 'zh-CN' });

// 角色由这几个假插件担：不放整次运行打的真界面系统插件，免得撞角色
async function withUiHost(
  plugins: readonly PlacedPluginRequest[],
  work: (host: HostProcess) => Promise<void>,
): Promise<void> {
  const host = await startTestHost({ plugins, shouldPlaceUiSystemPlugins: false });
  try {
    await work(host);
  } finally {
    await host.stop();
  }
}

/**
 * 把 host 当本机 host 插进页面的上下文（整页重载以后照样在），打开页面。`search` 是额外的查询参数；`hasFixtures` 为假时不编进
 * 测试构建的卡片夹具。不等页面起好：起不来的用例页面会自己重载。
 */
async function openUiPage(
  page: Page,
  host: HostProcess,
  options: { readonly search?: string; readonly hasFixtures?: boolean } = {},
): Promise<void> {
  await plugLocalHost(page.context(), host);
  const query = new URLSearchParams(options.hasFixtures === false ? { fixtures: 'none' } : {});
  if (options.search !== undefined) {
    query.set(options.search, '');
  }
  await page.goto(`/?${query.toString()}`);
}

function rootText(role: keyof typeof UI_ROLE_LABELS, version: string): string {
  return `${UI_ROLE_LABELS[role]} ${version}`;
}

// 记一下这一页：整页重载以后就没了
async function markPage(page: Page): Promise<void> {
  await page.evaluate((name) => Reflect.set(globalThis, name, true), NOT_RELOADED);
}

async function isSamePage(page: Page): Promise<boolean> {
  return page.evaluate((name) => Reflect.get(globalThis, name) === true, NOT_RELOADED);
}

test('V3：三个界面系统插件页面一起来就并行起，各挂一层；第一帧只等画布，侧边栏晚 3 秒也不挡', async ({
  page,
}) => {
  const plugins = [
    uiRolePlugin('canvas', V1),
    uiRolePlugin('sidebar', V1, { delayMs: SIDEBAR_DELAY_MS }),
    uiRolePlugin('settings', V1),
  ];
  await withUiHost(plugins, async (host) => {
    const firstFrameAt: number[] = [];
    page.on('websocket', (socket) => {
      socket.on('framesent', ({ payload }) => {
        if (String(payload).includes('reportFirstFrame')) {
          firstFrameAt.push(Date.now());
        }
      });
    });
    await openUiPage(page, host, { hasFixtures: false });
    await expect(page.getByText(rootText('canvas', V1))).toBeAttached();
    await expect(page.getByText(rootText('settings', V1))).toBeAttached();
    await expect.poll(() => firstFrameAt.length).toBe(1);
    await expect(page.getByText(rootText('sidebar', V1))).toBeAttached({
      timeout: SIDEBAR_DELAY_MS * 2,
    });
    const sidebarAt = Date.now();
    expect(sidebarAt - (firstFrameAt[0] ?? sidebarAt)).toBeGreaterThan(SIDEBAR_DELAY_MS / 2);
  });
});

test('测试钩子经 ctx（需求 0284）：界面系统插件经 ctx.testing 交的接口，从 openatelierTest.plugins 按插件 id 拿得到', async ({
  page,
}) => {
  await withUiHost([uiRolePlugin('canvas', V1)], async (host) => {
    await openUiPage(page, host, { hasFixtures: false });
    await expect(page.getByText(rootText('canvas', V1))).toBeAttached();
    const label = await page.evaluate((pluginId) => {
      const api: unknown = globalThis.openatelierTest?.plugins[pluginId];
      const read: unknown =
        typeof api === 'object' && api !== null ? Reflect.get(api, 'label') : undefined;
      return typeof read === 'function' ? String(Reflect.apply(read, api, [])) : undefined;
    }, uiRolePluginId('canvas'));
    expect(label).toBe(rootText('canvas', V1));
  });
});

test('V4：画布新版本 apply 抛错：提示一条、整页重载，只有画布换回上一个版本，设置不动', async ({
  page,
}) => {
  const plugins = [
    uiRolePlugin('canvas', V1),
    uiRolePlugin('canvas', V2, { failsWhenQueryHas: '' }),
    uiRolePlugin('settings', V1),
  ];
  await withUiHost(plugins, async (host) => {
    await openUiPage(page, host, { hasFixtures: false });
    await expect(page.getByText('画布起不来，换回上一个版本，正在重新载入界面')).toBeVisible();
    await expect(page.getByText(rootText('canvas', V1))).toBeAttached();
    await expect(page.getByText(rootText('settings', V1))).toBeAttached();
  });
});

test('V4：画布、设置的新版本一起坏：各退各的，重载以后都是上一个版本', async ({ page }) => {
  const plugins = [
    uiRolePlugin('canvas', V1),
    uiRolePlugin('canvas', V2, { failsWhenQueryHas: '' }),
    uiRolePlugin('settings', V1),
    uiRolePlugin('settings', V2, { failsWhenQueryHas: '' }),
  ];
  await withUiHost(plugins, async (host) => {
    await openUiPage(page, host, { hasFixtures: false });
    await expect(page.getByText(rootText('canvas', V1))).toBeAttached();
    await expect(page.getByText(rootText('settings', V1))).toBeAttached();
  });
});

test('V4：设置坏了、没有上一个可退：不白重载，页面照常开、只缺它，提示带「恢复插件…」', async ({
  page,
}) => {
  const plugins = [
    uiRolePlugin('canvas', V1),
    uiRolePlugin('settings', V2, { failsWhenQueryHas: '' }),
  ];
  await withUiHost(plugins, async (host) => {
    await openUiPage(page, host, { hasFixtures: false });
    await expect(page.getByText(rootText('canvas', V1))).toBeAttached();
    await markPage(page);
    await expect(page.getByText('设置起不来，也没有可以换回的版本')).toBeVisible();
    await expect(page.getByRole('button', { name: '恢复插件…' })).toBeVisible();
    await page.waitForTimeout(PAST_RELOAD_NOTICE_MS);
    expect(await isSamePage(page)).toBe(true);
  });
});

test('V37：多窗口：一个窗口的画布起不来，只重载那一个窗口', async ({ page }) => {
  const plugins = [
    uiRolePlugin('canvas', V1),
    uiRolePlugin('canvas', V2, { failsWhenQueryHas: BREAK_QUERY }),
  ];
  await withUiHost(plugins, async (host) => {
    await openUiPage(page, host, { hasFixtures: false });
    await expect(page.getByText(rootText('canvas', V2))).toBeAttached();
    await markPage(page);
    const broken = await page.context().newPage();
    await openUiPage(broken, host, { hasFixtures: false, search: BREAK_QUERY });
    await expect(broken.getByText(rootText('canvas', V1))).toBeAttached();
    await page.waitForTimeout(PAST_RELOAD_NOTICE_MS);
    expect(await isSamePage(page)).toBe(true);
  });
});

test('V39、V38：设置 10 秒没起来，提示「设置没起来，正在重新载入界面」、整页重载；正在打的字重载以后还在', async ({
  page,
}) => {
  const plugins = [
    uiRolePlugin('canvas', V1),
    uiRolePlugin('settings', V1),
    uiRolePlugin('settings', V2, { delayMs: TOO_LATE_MS }),
  ];
  await withUiHost(plugins, async (host) => {
    await openUiPage(page, host);
    // 画布起来了，测试钩子也就在了；设置还要 10 秒才超时
    await expect(page.getByText(rootText('canvas', V1))).toBeAttached();
    const workbench = new WorkbenchPage(page);
    const note = await createCard(
      page,
      { kind: 'content', component: CARDS.note, params: {} },
      NOTE_SIZE,
    );
    await workbench.fillWithoutScrolling(
      workbench.card(note.cardId).getByRole('textbox', { name: '便签' }),
      DRAFT,
    );
    await expect(page.getByText('设置没起来，正在重新载入界面')).toBeVisible({
      timeout: TOO_LATE_MS,
    });
    await expect(page.getByText(rootText('settings', V1))).toBeAttached({ timeout: TOO_LATE_MS });
    await expect(workbench.card(note.cardId).getByRole('textbox', { name: '便签' })).toHaveValue(
      DRAFT,
    );
  });
});

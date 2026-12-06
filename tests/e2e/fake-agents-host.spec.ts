import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test } from '@playwright/test';

// 一个文件一台假 host：起 host 进程要几秒
let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

test('页面经测试钩子接上假 host：连上，对话服务和目录服务都可用', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(
    ({ address, credential }) =>
      globalThis.openatelierTest?.hosts.add({ address, credential, isLocal: true }),
    { address: fakeHost.url, credential: fakeHost.credential },
  );
  await expect
    .poll(() =>
      page.evaluate(() => {
        const [connection] = globalThis.openatelierTest?.hosts.list() ?? [];
        return connection === undefined
          ? null
          : {
              hostId: connection.hostId,
              state: connection.state,
              agents: connection.services['agents']?.available,
              workspaces: connection.services['workspaces']?.available,
            };
      }),
    )
    .toEqual({ hostId: fakeHost.hostId, state: 'online', agents: true, workspaces: true });
});

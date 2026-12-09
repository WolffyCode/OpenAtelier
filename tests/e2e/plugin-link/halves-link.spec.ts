import { expect, test } from '@playwright/test';
import { startHostProcess, type HostProcess } from '@openatelier/testkit/node';
import { WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import {
  attachHost,
  BACKEND_ID,
  increment,
  LINK_HOST_ENTRY,
  placeCounter,
  recordPluginFrames,
  setBackendEnabled,
} from './link-page.ts';

test.use({ locale: 'zh-CN' });
const RECONNECT_REJECTION_TIMEOUT_MS = 15_000;
let hostA: HostProcess;
let hostB: HostProcess;
test.beforeAll(async () => {
  hostA = await startHostProcess({ entry: LINK_HOST_ENTRY });
  hostB = await startHostProcess({ entry: LINK_HOST_ENTRY });
});
test.afterAll(async () => {
  await Promise.all([hostA?.stop(), hostB?.stop()]);
});

test('两个 host：停用 B 只挡 B；启用后原卡订阅续上（场景 9、9a）', async ({ page }) => {
  const workbench = new WorkbenchPage(page);
  const frames = recordPluginFrames(page);
  await workbench.open();
  expect(
    await page.evaluate(
      (id) => globalThis.openatelierTest?.plugins.list().find((plugin) => plugin.id === id)?.role,
      BACKEND_ID,
    ),
  ).toBe('third-party');
  await attachHost(page, hostA);
  await attachHost(page, hostB);
  const first = await placeCounter(workbench, hostA, 0);
  const second = await placeCounter(workbench, hostB, 400);
  const countA = first.card.getByRole('status', { name: '后台计数' });
  const countB = second.card.getByRole('status', { name: '后台计数' });
  await expect(countA).toHaveText('0');
  await expect(countB).toHaveText('0');
  await increment(page, first.tabId);
  await increment(page, second.tabId);
  await expect(countA).toHaveText('1');
  await expect(countB).toHaveText('1');
  await setBackendEnabled(hostB, false);
  await expect(second.card.getByRole('alert')).toHaveText('插件「示例后台」在这台 host 上没在运行');
  const requestsBefore = frames.filter(
    ({ address, frame }) => address === hostB.url && frame.t === 'req',
  ).length;
  await increment(page, second.tabId);
  expect(
    frames.filter(({ address, frame }) => address === hostB.url && frame.t === 'req'),
  ).toHaveLength(requestsBefore);
  await increment(page, first.tabId);
  await expect(countA).toHaveText('2');
  const subscriptionsBefore = frames.filter(
    ({ address, frame }) => address === hostB.url && frame.t === 'sub',
  ).length;
  await setBackendEnabled(hostB, true);
  await expect(second.card.getByRole('alert')).toHaveCount(0);
  await expect(countB).toHaveText(/^\d+$/);
  const resumedCount = Number(await countB.innerText());
  await increment(page, second.tabId);
  await expect(countB).toHaveText(String(resumedCount + 1));
  expect(
    frames.filter(({ address, frame }) => address === hostB.url && frame.t === 'sub'),
  ).toHaveLength(subscriptionsBefore + 1);
});

for (const variant of [
  {
    name: '契约不匹配',
    env: { OPENATELIER_TEST_PLUGIN_CONTRACT: '2' },
    text: '版本不匹配：这边第 1 级，host 第 2 级',
  },
  {
    name: '没安装',
    env: { OPENATELIER_TEST_WITHOUT_BACKEND: '1' },
    text: '这台 host 没装插件「示例后台」',
  },
]) {
  test(`${variant.name}：卡片说明原因且不发请求、不订话题`, async ({ page }) => {
    const host = await startHostProcess({ entry: LINK_HOST_ENTRY, env: variant.env });
    try {
      const workbench = new WorkbenchPage(page);
      const frames = recordPluginFrames(page);
      await workbench.open();
      await attachHost(page, host);
      const { card, tabId } = await placeCounter(workbench, host, 0);
      await expect(card.getByRole('alert')).toHaveText(variant.text);
      await increment(page, tabId);
      expect(frames).toHaveLength(0);
      await expect(card.getByRole('button', { name: '加一' })).toBeDisabled();
    } finally {
      await host.stop();
    }
  });
}

test('离线与拒绝用各自文案，不能继续加一', async ({ page }) => {
  const host = await startHostProcess({ entry: LINK_HOST_ENTRY });
  let replacement: HostProcess | undefined;
  try {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await attachHost(page, host);
    const { card } = await placeCounter(workbench, host, 0);
    await expect(card.getByRole('status', { name: '后台计数' })).toHaveText('0');
    await host.stop();
    await expect(card.getByRole('alert')).toHaveText('与 host 的连接已断开，等待重连');
    await expect(card.getByRole('button', { name: '加一' })).toBeDisabled();
    // 同一地址换成全新测试 host；页面带原凭据重连，得到真实的握手拒绝。
    replacement = await startHostProcess({ entry: LINK_HOST_ENTRY, port: host.port });
    await expect(card.getByRole('alert')).toHaveText('host 拒绝了连接，请检查凭据或协议版本', {
      timeout: RECONNECT_REJECTION_TIMEOUT_MS,
    });
    await expect(card.getByRole('button', { name: '加一' })).toBeDisabled();
  } finally {
    await Promise.all([host.stop(), replacement?.stop()]);
  }
});

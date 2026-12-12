// 端到端测试里页面的 /plugins/ 转给这条用例的 host（需求 0242，方案第 2.10 节）：页面一律从自己的源取本机 host 上的插件
// 文件。testkit 的 connectHost 把 host 插进浏览器上下文（需求 0266），上下文的路由把 /plugins/ 原样转给这一刻插着的那台；
// 只验转发的那条用 routePluginFiles 在页面上转给假 host。host 只回登记着的那一版那一代的文件
import { connectHost, routePluginFiles } from '@openatelier/testkit/e2e';
import { RECORDED_SCRIPT, startRecordingHost } from '@openatelier/testkit/node';
import { expect, test } from '@playwright/test';
import { DEMO_BACKEND_ID, startCounterHost } from './clipboard-page.ts';

test('页面同源取 /plugins/：登记着的文件从 host 拿到，没登记的 404', async ({ page }) => {
  const host = await startCounterHost();
  try {
    await connectHost(page, host);
    const fetchStatus = (path: string) =>
      page.evaluate(async (url) => {
        const response = await fetch(url);
        return { status: response.status, type: response.headers.get('content-type') ?? '' };
      }, path);
    const registered = await fetchStatus(`/plugins/${DEMO_BACKEND_ID}/0.0.0-alpha/~1/shared.js`);
    expect(registered.status).toBe(200);
    expect(registered.type).toContain('javascript');
    expect((await fetchStatus(`/plugins/${DEMO_BACKEND_ID}/0.0.0-alpha/~2/shared.js`)).status).toBe(
      404,
    );
    expect((await fetchStatus('/plugins/alice.%E6%B2%A1%E6%9C%89/1.0.0/~1/page.js')).status).toBe(
      404,
    );
  } finally {
    await host.stop();
  }
});

test('转给 host 的路径原样：中文、空格、+ 不被解码改写，查询串带上', async ({ page }) => {
  const fakeHost = await startRecordingHost();
  try {
    await routePluginFiles(page, { url: fakeHost.address });
    await page.goto('/');
    const path = '/plugins/alice.%E6%BC%94%E7%A4%BA/1.0.0%2Bbuild%20x/~2/page.js';
    const text = await page.evaluate(async (url) => (await fetch(url)).text(), `${path}?v=1`);
    expect(text).toBe(RECORDED_SCRIPT);
    expect(fakeHost.requested).toEqual([`${path}?v=1`]);
  } finally {
    await fakeHost.close();
  }
});

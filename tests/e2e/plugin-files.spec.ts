// 端到端测试里页面的 /plugins/ 转给这条用例的 host（需求 0242，方案第 2.10 节）：页面一律从自己的源取本机 host 上的插件
// 文件，testkit 的 connectHost 用 page.route 把它们原样转过去；host 只回登记着的那一版那一代的文件
import { connectHost } from '@openatelier/testkit/e2e';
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

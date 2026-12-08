import { expect, type Page } from '@playwright/test';
import { clientFrameSchema, type ClientFrame } from '@openatelier/sdk';
import { connectProtocolClient, frameOf, type HostProcess } from '@openatelier/testkit/node';
import { CARDS, type WorkbenchPage } from '../canvas-shell/workbench-page.ts';

/** 示例后台插件和卡片的 id。 */
export const BACKEND_ID = 'alice.demo-backend';
/** 计数组件与服务使用同一个名字。 */
const COUNTER = `${BACKEND_ID}/counter`;
/** 只起假对话和示例后台的测试入口。 */
export const LINK_HOST_ENTRY = new URL(
  '../../../apps/host/src/testing/plugin-link-host.ts',
  import.meta.url,
);

/** 记录页面实际发到各 host 的请求和订阅，握手凭据不保存。 */
export function recordPluginFrames(page: Page) {
  const frames: { address: string; frame: ClientFrame }[] = [];
  page.on('websocket', (socket) =>
    socket.on('framesent', ({ payload }) => {
      const frame = clientFrameSchema.parse(JSON.parse(String(payload)));
      const isPluginFrame =
        (frame.t === 'req' && frame.method.startsWith(COUNTER)) ||
        (frame.t === 'sub' && frame.topic.startsWith(COUNTER));
      if (isPluginFrame) {
        frames.push({ address: socket.url(), frame });
      }
    }),
  );
  return frames;
}

/** 把测试 host 接进已经打开的页面，等连接与插件状态可读。 */
export async function attachHost(page: Page, host: HostProcess): Promise<void> {
  await page.evaluate((endpoint) => globalThis.openatelierTest?.hosts.add(endpoint), {
    address: host.url,
    credential: host.credential,
  });
  await expect
    .poll(() =>
      page.evaluate(
        (id) => globalThis.openatelierTest?.hosts.list().find((info) => info.hostId === id)?.state,
        host.hostId,
      ),
    )
    .toBe('online');
}

/** 经外壳命令打开带 hostId 的计数卡，不给外壳增加专用入口。 */
export async function placeCounter(workbench: WorkbenchPage, host: HostProcess, col: number) {
  const { cardId } = await workbench.placeCard(CARDS.note, { col, row: 0, w: 10, h: 8 });
  await workbench.dispatchCanvas('addTab', {
    cardId,
    tab: { kind: 'content', component: COUNTER, params: { hostId: host.hostId } },
  });
  const { activeTabId } = await workbench.cardState(cardId);
  return { card: workbench.card(cardId), tabId: activeTabId };
}

/** 独立控制连接只修改指定 host，页面仍经自己的连接收状态。 */
export async function setBackendEnabled(host: HostProcess, isEnabled: boolean): Promise<void> {
  const client = await connectProtocolClient(host.url);
  try {
    const hello = await client.hello(host.credential);
    expect(hello.t).toBe('welcome');
    client.send({
      t: 'req',
      id: 'toggle',
      method: 'plugins.setEnabled',
      input: { id: BACKEND_ID, enabled: isEnabled },
    });
    const response = await client.next(frameOf('res', 'toggle'));
    expect(response.result.ok).toBe(true);
  } finally {
    client.close();
    await client.closed;
  }
}

/** 用同一模型命令测可用与被阻止的调用。 */
export async function increment(page: Page, tabId: string): Promise<void> {
  await page.evaluate((id) => globalThis.openatelierTest?.dispatchTab(id, 'increment', {}), tabId);
}

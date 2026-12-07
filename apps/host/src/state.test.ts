// 插件状态的 host 契约测试（需求 0110）：起真实的 host 进程（入口 testing/plugin-lab-host.ts，装着 demo-backend），
// 直接收发协议帧。文件怎么读、怎么写、怎么排队的细节由 host-core 里 state/ 的单测验。
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  pluginsContract,
  stateContract,
  STATE_VALUE_MAX_BYTES,
  z,
  wireName,
  type HostFrame,
  type PluginInfo,
} from '@openatelier/sdk';
import {
  frameOf,
  startHostProcess,
  waitUntil,
  type HostProcess,
  type ProtocolClient,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { errorCodeOf } from './testing/fs-connection.ts';
import { DEMO_BACKEND } from './testing/plugin-lab.ts';
import { call, nextId, openClient } from './testing/protocol-session.ts';

const LAB_ENTRY = new URL('testing/plugin-lab-host.ts', import.meta.url);
// 起真实进程要几百毫秒，机器忙时更久
const HOST_START_TIMEOUT_MS = 30_000;
const STATE_NAME = 'count';
const STATE_TOPIC = 'state.changes';
const REF = { plugin: DEMO_BACKEND.id, name: STATE_NAME };
// 这份状态的值是数字
const snapshotSchema = stateContract.methods.get.output.extend({ value: z.number() });
const installedEvent = pluginsContract.topics.installed.event;
const NOT_FOUND = 'NOT_FOUND';
const INVALID_INPUT = 'INVALID_INPUT';
const CONFLICT = 'CONFLICT';
const SET_ASIDE = 41;
const FIRST_REVISION = 1;

type EventFrame = Extract<HostFrame, { t: 'sub.event' }>;

function stateFile(home: string): string {
  return join(home, 'state', DEMO_BACKEND.id, `${STATE_NAME}.json`);
}

/** 这个连接上某条订阅的下一帧开场或增量。 */
async function nextData<T>(
  client: ProtocolClient,
  id: string,
  parse: (data: unknown) => T,
): Promise<T> {
  const isMine = (frame: HostFrame): frame is EventFrame | Extract<HostFrame, { t: 'sub.open' }> =>
    (frame.t === 'sub.open' || frame.t === 'sub.event') && frame.id === id;
  const frame = await client.next(isMine);
  return parse(frame.data);
}

/** 现在的样子。 @throws（Promise 失败）这份状态没登记着时 */
type Snapshot = z.output<typeof snapshotSchema>;

async function getCount(client: ProtocolClient): Promise<Snapshot> {
  const { result } = await call(client, 'state.get', REF);
  if (!result.ok) {
    throw new Error(`读不到状态：${result.error.code}`);
  }
  return snapshotSchema.parse(result.output);
}

/** 等到这份状态登记着（插件起回来、重新登记要一会儿）。 */
function waitUntilRegistered(client: ProtocolClient): Promise<true> {
  const probe = async (): Promise<true | undefined> => {
    const { result } = await call(client, 'state.get', REF);
    return result.ok ? true : undefined;
  };
  return waitUntil(probe, 'demo-backend 的状态登记回来');
}

/** 订上这份状态的 `changes`。 */
function watchCount(client: ProtocolClient) {
  const id = nextId('state');
  client.send({ t: 'sub', id, topic: STATE_TOPIC, args: REF });
  return {
    id,
    next: (): Promise<Snapshot> => nextData(client, id, (data) => snapshotSchema.parse(data)),
    /** host 关了这条订阅时拿到它的错误码。 */
    closedCode: async (): Promise<string | undefined> => {
      const frame = await client.next(frameOf('sub.closed', id));
      return frame.error?.code;
    },
  };
}

/** 订上 `plugins.installed`，等某个插件满足条件的那条变化。 */
function watchInstalled(client: ProtocolClient) {
  const id = nextId('installed');
  client.send({ t: 'sub', id, topic: wireName(pluginsContract, 'installed'), args: {} });
  const isMine = (frame: HostFrame): frame is EventFrame =>
    frame.t === 'sub.event' && frame.id === id;
  return {
    id,
    async waitFor(matches: (plugin: PluginInfo) => boolean): Promise<void> {
      for (;;) {
        const event = await client.next(isMine);
        if (installedEvent.parse(event.data).changed.some(matches)) {
          return;
        }
      }
    },
  };
}

describe('插件状态（真实 host 进程）', () => {
  let host: HostProcess;
  let client: ProtocolClient;

  beforeAll(async () => {
    host = await startHostProcess({ entry: LAB_ENTRY });
    ({ client } = await openClient(host));
  }, HOST_START_TIMEOUT_MS);

  afterAll(async () => {
    client.close();
    await host.stop();
  });

  test('welcome 的服务表里有核心服务 state', async () => {
    const { welcome } = await openClient(host);
    expect(welcome.services.state).toEqual({ available: true });
  });

  test('demo-backend 的计数记在 state/<插件 id>/<状态名>.json：加一次，文件的 revision 加一、值跟着变', async () => {
    const before = await getCount(client);
    const response = await call(client, `${DEMO_BACKEND.service}.increment`, {});
    const after = { value: before.value + 1, revision: before.revision + 1 };
    expect(response.result).toEqual({ ok: true, output: { count: after.value } });
    expect(JSON.parse(await readFile(stateFile(host.home), 'utf8'))).toEqual({
      version: 1,
      revision: after.revision,
      value: after.value,
    });
    expect(await getCount(client)).toEqual(after);
  });

  test('update 带 expectedRevision：对不上 CONFLICT、什么都不写；值不合声明或者太大 INVALID_INPUT；对得上就写', async () => {
    const before = await getCount(client);
    const stale = await call(client, 'state.update', {
      ...REF,
      value: 100,
      expectedRevision: before.revision + 1,
    });
    expect(errorCodeOf(stale.result)).toBe(CONFLICT);
    for (const value of ['不是数字', 'x'.repeat(STATE_VALUE_MAX_BYTES)]) {
      const wrong = await call(client, 'state.update', {
        ...REF,
        value,
        expectedRevision: before.revision,
      });
      expect(errorCodeOf(wrong.result)).toBe(INVALID_INPUT);
    }
    expect(await getCount(client)).toEqual(before);

    const accepted = await call(client, 'state.update', {
      ...REF,
      value: SET_ASIDE,
      expectedRevision: before.revision,
    });
    const after = { value: SET_ASIDE, revision: before.revision + 1 };
    expect(accepted.result).toEqual({ ok: true, output: { revision: after.revision } });
    expect(await getCount(client)).toEqual(after);
  });

  test('没声明的名字、没装的插件：NOT_FOUND', async () => {
    const undeclared = await call(client, 'state.get', {
      plugin: DEMO_BACKEND.id,
      name: 'nope',
    });
    expect(errorCodeOf(undeclared.result)).toBe(NOT_FOUND);
    const stranger = await call(client, 'state.get', { plugin: 'bob.nobody', name: STATE_NAME });
    expect(errorCodeOf(stranger.result)).toBe(NOT_FOUND);
  });

  test('两个客户端经 changes 同步：开场是现在的样子；一边改，两边都收到新的整份', async () => {
    const second = await openClient(host);
    const firstWatch = watchCount(client);
    const secondWatch = watchCount(second.client);
    const before = await getCount(client);
    expect(await firstWatch.next()).toEqual(before);
    expect(await secondWatch.next()).toEqual(before);

    const change = await call(client, 'state.update', {
      ...REF,
      value: before.value + 1,
      expectedRevision: before.revision,
    });
    expect(change.result.ok).toBe(true);

    const after = { value: before.value + 1, revision: before.revision + 1 };
    expect(await firstWatch.next()).toEqual(after);
    expect(await secondWatch.next()).toEqual(after);
    second.client.close();
  });

  test('停用：订阅 reset、状态读不到，文件留着；启用回来读回上次的值，能重新订上', async () => {
    const before = await getCount(client);
    const watch = watchCount(client);
    expect(await watch.next()).toEqual(before);
    const installed = watchInstalled(client);
    await client.next(frameOf('sub.open', installed.id));

    await call(client, 'plugins.setEnabled', { id: DEMO_BACKEND.id, enabled: false });
    // 撤登记的那一下：这条订阅被 reset，之后状态读不到
    await client.next(frameOf('sub.reset', watch.id));
    expect(errorCodeOf((await call(client, 'state.get', REF)).result)).toBe(NOT_FOUND);
    expect(JSON.parse(await readFile(stateFile(host.home), 'utf8')).value).toBe(before.value);
    expect(await watchCount(client).closedCode()).toBe(NOT_FOUND);

    await call(client, 'plugins.setEnabled', { id: DEMO_BACKEND.id, enabled: true });
    await waitUntilRegistered(client);
    expect(await getCount(client)).toEqual(before);
    const again = watchCount(client);
    expect(await again.next()).toEqual(before);
    client.send({ t: 'unsub', id: installed.id });
  });
});

test(
  'host 停了，用同一个数据目录再起：计数还在，revision 接着往上加',
  async () => {
    const home = await mkdtemp(join(tmpdir(), 'openatelier-state-restart-'));
    const first = await startHostProcess({ entry: LAB_ENTRY, home });
    let second: HostProcess | undefined;
    try {
      const firstClient = await openClient(first);
      await call(firstClient.client, `${DEMO_BACKEND.service}.increment`, {});
      await call(firstClient.client, `${DEMO_BACKEND.service}.increment`, {});
      const before = await getCount(firstClient.client);
      expect(before).toEqual({ value: 2, revision: 2 });
      firstClient.client.close();
      await first.stop();

      second = await startHostProcess({ entry: LAB_ENTRY, home });
      const reopened = await openClient(second);
      expect(await getCount(reopened.client)).toEqual(before);
      // 后台半起来时读的就是这份状态：话题的开场是上次的数，再加一接着往上
      const subscription = nextId('count');
      reopened.client.send({
        t: 'sub',
        id: subscription,
        topic: `${DEMO_BACKEND.service}.count`,
        args: {},
      });
      const opening = await reopened.client.next(frameOf('sub.open', subscription));
      expect(opening.data).toEqual({ count: 2 });
      const response = await call(reopened.client, `${DEMO_BACKEND.service}.increment`, {});
      expect(response.result).toEqual({ ok: true, output: { count: 3 } });
      expect(await getCount(reopened.client)).toEqual({
        value: 3,
        revision: before.revision + FIRST_REVISION,
      });
      reopened.client.close();
    } finally {
      await second?.stop();
      await first.stop();
      await rm(home, { recursive: true, force: true });
    }
  },
  HOST_START_TIMEOUT_MS,
);

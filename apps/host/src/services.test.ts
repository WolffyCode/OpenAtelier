// 服务中介和扩展点（需求 0252，〔服务〕层，设计第 5、6 节）：演示服务和个人插件夹具现打成包放进插件仓，起真实的 host 进程，
// 经协议看口子的登记和拒（A10）、没声明就用的当场被拒（A4）、「这台主机没这项能力」（A8）；换代接得上（A7 的 P3 自动化）用进程内
// 的 host，测试像开发入口那样亲手报「仓库插件又构建好一代」。
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRepoCandidate, type PluginCandidate } from '@openatelier/host-core';
import { placePluginPackage } from '@openatelier/host-core/place-package';
import { unpackPluginPackage } from '@openatelier/host-core/plugin-package';
import { hostStatusSchema, type ServiceStatus } from '@openatelier/sdk';
import { frameOf, PLUGIN_SOURCES, waitUntil, type ProtocolClient } from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import { startExampleHostInProcess } from './testing/example-hosts.ts';
import {
  installedIn,
  packPlugin,
  scratchPluginHome,
  startPluginStoreHost,
} from './testing/plugin-store-hosts.ts';
import {
  call,
  callOk,
  nextEvent,
  openClient,
  openSubscription,
  subscribe,
  type SubscriptionEvent,
} from './testing/protocol-session.ts';

// 每个包都要构建、跑一遍记录子进程，再起真实进程
const TEST_TIMEOUT_MS = 180_000;
const SERVICE = 'openatelier.demo-service';
const ECHO = 'openatelier.demo-service/echo';
const ECHO_METHOD = `${ECHO}.echo`;
const TICKS_TOPIC = `${ECHO}.ticks`;
const STATUS_TOPIC = 'openatelier.shell/host.status';
const CONFIG_UPDATE_METHOD = 'openatelier.shell/config.update';
const PREVIOUS = '0.1.0-beta';
const CURRENT = '0.1.1-beta';
// 换代以后数几下 ticks：每秒一下
const TICKS_AFTER_SWAP = 3;

interface Packages {
  readonly directory: string;
  readonly demoService: string;
  readonly greeterNew: string;
  readonly greeterPlain: string;
  readonly greeterTakes: string;
}

let packages: Packages;

beforeAll(async () => {
  const directory = await mkdtemp(join(tmpdir(), 'oa-services-packages-'));
  const personal = async (source: string, name: string): Promise<string> =>
    packPlugin(join(directory, name), { source, version: PREVIOUS, isSigned: false });
  packages = {
    directory,
    demoService: await packPlugin(directory, {
      source: PLUGIN_SOURCES.demoService,
      version: PREVIOUS,
      isSigned: true,
    }),
    greeterNew: await personal(PLUGIN_SOURCES.greeterNew, 'greeter-new'),
    greeterPlain: await personal(PLUGIN_SOURCES.greeterPlain, 'greeter-plain'),
    greeterTakes: await personal(PLUGIN_SOURCES.greeterTakes, 'greeter-takes'),
  };
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await rm(packages.directory, { recursive: true, force: true });
});

// 演示服务签了名、转正了（不在试用中）；个人插件夹具不签名，跟本地导入的一样
async function homeWith(personal: readonly string[]): Promise<string> {
  const { home } = await scratchPluginHome();
  await placePluginPackage(home, packages.demoService, { isProven: true });
  for (const file of personal) {
    await placePluginPackage(home, file, { origin: 'local' });
  }
  return home;
}

async function echo(client: ProtocolClient, input: { text: string; greeter?: string }) {
  return (await call(client, ECHO_METHOD, input)).result;
}

function echoStatusIn(data: unknown): ServiceStatus | undefined {
  return hostStatusSchema.parse(data).services[ECHO];
}

// 状态话题一变就推整份，中间可能还有别的服务在变：一直读到回声服务是这个状态
async function echoReaching(
  client: ProtocolClient,
  subscriptionId: string,
  state: ServiceStatus['state'],
): Promise<ServiceStatus> {
  for (;;) {
    const found = echoStatusIn((await nextEvent(client, subscriptionId)).data);
    if (found?.state === state) {
      return found;
    }
  }
}

// 一直读到回声服务是这个状态，回一路上它的状态（连着一样的只记一次：状态话题别的服务变了也推整份）
async function echoStatesUntil(
  client: ProtocolClient,
  subscriptionId: string,
  state: ServiceStatus['state'],
): Promise<ServiceStatus['state'][]> {
  const states: ServiceStatus['state'][] = [];
  while (states.at(-1) !== state) {
    const found = echoStatusIn((await nextEvent(client, subscriptionId)).data)?.state;
    if (found !== undefined && found !== states.at(-1)) {
      states.push(found);
    }
  }
  return states;
}

// 订阅状态话题，等回声服务在线（系统插件一起来就跑，开场时可能还在起）
async function statusWithEchoOnline(client: ProtocolClient): Promise<string> {
  const status = await openSubscription(client, { topic: STATUS_TOPIC });
  if (echoStatusIn(status.data)?.state !== 'online') {
    await echoReaching(client, status.id, 'online');
  }
  return status.id;
}

async function setPretendNoEcho(client: ProtocolClient, isPretending: boolean): Promise<void> {
  await callOk(client, CONFIG_UPDATE_METHOD, {
    category: SERVICE,
    changes: [{ op: 'set', path: ['pretendNoEcho'], value: isPretending }],
  });
}

// host 的拒进日志，也进插件列表的 problem（需求 0262，见 plugin-service.test.ts）：这里按日志核，那一行带着整条拒的 JSON
async function rejectionsIn(logFile: string): Promise<unknown[]> {
  const marker = '往口子里插的一条没登记上：';
  const lines = (await readFile(logFile, 'utf8')).split('\n');
  return lines
    .filter((line) => line.includes(marker))
    .map((line): unknown => JSON.parse(line.slice(line.indexOf(marker) + marker.length)));
}

describe('服务中介和扩展点（需求 0252）', () => {
  test(
    'A10：个人插件在演示服务占着的 plain 上不写 takes 被拒、日志写清撞了谁；写了 takes 的照常登记，echo plain 叫醒的是它',
    async () => {
      const home = await homeWith([packages.greeterPlain, packages.greeterTakes]);
      const host = await startPluginStoreHost(home);
      const { client } = await openClient(host);
      await statusWithEchoOnline(client);

      const echoed = await echo(client, { text: '你好', greeter: 'plain' });

      expect(echoed).toMatchObject({
        ok: true,
        output: { text: '顶替：你好', by: 'tester.greeter-takes' },
      });
      const rejections = await waitUntil(async () => {
        const found = await rejectionsIn(host.logFile);
        return found.length > 0 ? found : undefined;
      }, '日志里有往口子里插被拒的那一行');
      expect(rejections).toEqual([
        {
          plugin: 'tester.greeter-plain',
          point: 'openatelier.demo-service/greeters',
          entry: 'plain',
          rejection: { reason: 'taken', by: SERVICE },
        },
      ]);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A4：个人插件用清单 requires.services 里没写的服务，当场被拒「没有声明」',
    async () => {
      const home = await homeWith([packages.greeterNew]);
      const host = await startPluginStoreHost(home);
      const { client } = await openClient(host);
      await statusWithEchoOnline(client);

      // greeter-new 说的时候试着 use 回声服务，把被拒的错误原样当作说出来的话
      const echoed = await echo(client, { text: '悄悄', greeter: 'whisper' });

      expect(echoed).toMatchObject({ ok: true, output: { by: 'tester.greeter-new' } });
      const said = echoed.ok ? Reflect.get(Object(echoed.output), 'text') : undefined;
      expect(said).toContain(`没有声明要用服务 ${ECHO}`);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A8：配置打开「假装没有回声」，门面变 unavailable 带原因、调用回 UNAVAILABLE，插件不算起不来；关掉回 online',
    async () => {
      const home = await homeWith([]);
      const host = await startPluginStoreHost(home);
      const { client } = await openClient(host);
      const statusId = await statusWithEchoOnline(client);

      await setPretendNoEcho(client, true);

      const unavailable = await echoReaching(client, statusId, 'unavailable');
      expect(unavailable).toMatchObject({
        reason: { 'zh-CN': '演示服务的配置里开了「假装这台主机没有回声」' },
      });
      expect(await echo(client, { text: '在吗' })).toMatchObject({
        ok: false,
        error: { code: 'UNAVAILABLE' },
      });
      const record = (await installedIn(home)).plugins[SERVICE];
      expect(record).toMatchObject({ isEnabled: true, current: { version: PREVIOUS } });
      expect(record?.trial).toBeUndefined();
      expect(record?.fallback).toBeUndefined();
      expect(record?.problem).toBeUndefined();

      await setPretendNoEcho(client, false);

      await echoReaching(client, statusId, 'online');
      expect(await echo(client, { text: '在吗' })).toMatchObject({
        ok: true,
        output: { text: '在吗' },
      });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A7（P3 自动化）：演示服务换成重打的一代，ticks 先照「不可用」关掉，状态 updating → online，回 online 后带旧游标重订：整份接上、原因 epoch-changed，之后不重号不跳号',
    async () => {
      const unpackRoot = await mkdtemp(join(tmpdir(), 'oa-services-repo-'));
      onTestFinished(() => rm(unpackRoot, { recursive: true, force: true }));
      const generationOf = async (file: string, generation: number): Promise<PluginCandidate> => {
        const unpacked = await unpackPluginPackage(file, unpackRoot);
        if (!unpacked.ok) {
          throw new Error(`拆不开 ${file}：${JSON.stringify(unpacked.problem)}`);
        }
        return readRepoCandidate(unpacked.directory, generation);
      };
      const rebuilt = await packPlugin(join(packages.directory, 'rebuilt'), {
        source: PLUGIN_SOURCES.demoService,
        version: CURRENT,
        isSigned: false,
      });
      const reportBuilt: ((candidate: PluginCandidate) => void)[] = [];
      const host = await startExampleHostInProcess({
        repoPlugins: {
          candidates: [await generationOf(packages.demoService, 1)],
          failures: [],
          watch: (onBuilt) => {
            reportBuilt.push(onBuilt);
            return () => undefined;
          },
        },
      });
      onTestFinished(() => host.stop());
      const { client } = await openClient(host);
      const statusId = await statusWithEchoOnline(client);
      const ticks = await openSubscription(client, { topic: TICKS_TOPIC });
      const lastBefore = await nextEvent(client, ticks.id);

      for (const onBuilt of reportBuilt) {
        onBuilt(await generationOf(rebuilt, 2));
      }

      expect(await client.next(frameOf('sub.closed', ticks.id))).toMatchObject({
        error: { code: 'UNAVAILABLE' },
      });
      // 新一代挂上前一直是 updating，不经过 starting（设计第 5.3 节）
      expect(await echoStatesUntil(client, statusId, 'online')).toEqual(['updating', 'online']);
      const resubscribed = await subscribe(client, {
        topic: TICKS_TOPIC,
        cursor: { epoch: lastBefore.epoch, seq: lastBefore.seq },
      });
      expect(resubscribed).toMatchObject({
        t: 'sub.open',
        mode: 'snapshot',
        reason: 'epoch-changed',
      });
      if (resubscribed.t !== 'sub.open') {
        throw new Error('重订被关了');
      }
      expect(resubscribed.epoch).not.toBe(lastBefore.epoch);
      const after: SubscriptionEvent[] = [];
      for (let count = 0; count < TICKS_AFTER_SWAP; count += 1) {
        after.push(await nextEvent(client, resubscribed.id));
      }
      const positions = after.map(({ epoch, prevSeq, seq }) => ({ epoch, prevSeq, seq }));
      const expected = positions.map((_, index) => ({
        epoch: resubscribed.epoch,
        prevSeq: resubscribed.seq + index,
        seq: resubscribed.seq + index + 1,
      }));
      expect(positions).toEqual(expected);
      expect(await echo(client, { text: '换了' })).toMatchObject({
        ok: true,
        output: { version: CURRENT },
      });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );
});

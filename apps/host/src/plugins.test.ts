// 插件机制的 host 契约测试（需求 0107、0242、0252）：插件现打包放进数据目录的插件仓，起真实的 host 进程（入口
// testing/example-host.ts），直接收发协议帧；host 照真的装载路（读插件仓 → 加载前核 → 按版本目录 import）登记它们
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PLUGIN_API_LEVELS,
  pluginsContract,
  wireName,
  z,
  type RegistryEntry,
} from '@openatelier/sdk';
import { installedFileOf } from '@openatelier/host-core/place-package';
import { writeSeeds } from '@openatelier/host-core/seeds-testing';
import {
  connectProtocolClient,
  frameOf,
  removePluginHome,
  startHostProcess,
  TEST_SIGNING_KEY_PEM,
  testTrustEnvironmentOf,
  waitUntil,
  type HostProcess,
  type ProtocolClient,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DEV_APP_VERSION } from './environment.ts';
import { BROKEN, DEMO_BACKEND, IMPOSTOR_ID, labHome } from './testing/plugin-lab.ts';
import {
  activatePlugins,
  call,
  callOk,
  nextId,
  openClient,
  type Welcome,
} from './testing/protocol-session.ts';
import { watchPlugins } from './testing/plugin-watch.ts';

const LAB_ENTRY = new URL('testing/example-host.ts', import.meta.url);
// 现打三个包、起真实进程，机器忙时要十几秒
const HOST_START_TIMEOUT_MS = 60_000;
const REGISTRY_TOPIC = wireName(pluginsContract, 'registry');
const registryTopic = pluginsContract.topics.registry;
const countSchema = z.object({ count: z.number() });

function entryIn(entries: readonly RegistryEntry[] | undefined, id: string) {
  return entries?.find((entry) => entry.id === id);
}

/** host 日志里带着 `text` 的那一行；还没有是 undefined。 */
async function logLineWith(host: HostProcess, text: string): Promise<string | undefined> {
  const log = await readFile(host.logFile, 'utf8');
  return log.split('\n').find((line) => line.includes(text));
}

/** 订注册表，等到某次推来的变化里 `matches` 成立。 */
async function nextRegistryChange(
  client: ProtocolClient,
  subscription: string,
  matches: (changes: z.output<typeof registryTopic.event>) => boolean,
): Promise<void> {
  for (;;) {
    const event = await client.next(frameOf('sub.event', subscription));
    if (matches(registryTopic.event.parse(event.data))) {
      return;
    }
  }
}

describe('插件机制（真实 host 进程）', () => {
  let home: string;
  let host: HostProcess;
  let client: ProtocolClient;
  let welcome: Welcome;
  // 刚起好、还没人要过的时候那一份
  let firstWelcome: Welcome;

  beforeAll(async () => {
    home = await labHome();
    host = await startHostProcess({ entry: LAB_ENTRY, home });
    const first = await openClient(host);
    firstWelcome = first.welcome;
    // 三个都是个人插件：页面要了才起（需求 0250）
    await activatePlugins(first.client, [DEMO_BACKEND.id, IMPOSTOR_ID, BROKEN.id]);
    first.client.close();
    ({ client, welcome } = await openClient(host));
  }, HOST_START_TIMEOUT_MS);

  afterAll(async () => {
    client.close();
    await host.stop();
    await removePluginHome(home);
  });

  test('welcome 报这台 host 的注册表、页面这一侧的接口级别、是不是安全模式；hostVersion 是开发版的号', () => {
    expect(welcome.hostVersion).toBe(DEV_APP_VERSION);
    expect(welcome.pluginApi).toEqual(PLUGIN_API_LEVELS);
    expect(welcome.safeMode).toBe(false);
    expect(entryIn(welcome.plugins, DEMO_BACKEND.id)).toMatchObject({
      version: '0.0.0-alpha',
      generation: 1,
      kind: 'personal',
      origin: 'local',
      page: { parts: ['page', 'style', 'host', 'shared'] },
    });
  });

  test('个人插件登记着、后台部分启动时不起，页面要了才起；没起时门面槽报 offline（需求 0250、0252）', () => {
    expect(entryIn(firstWelcome.plugins, DEMO_BACKEND.id)).toBeDefined();
    expect(firstWelcome.services[DEMO_BACKEND.service]).toMatchObject({ state: 'offline' });
    expect(welcome.services[DEMO_BACKEND.service]).toMatchObject({ state: 'online' });
  });

  test('清单里没声明就去提供别人服务名的插件起不来，日志写明是哪个服务；demo-backend 的服务不受影响（需求 0252）', async () => {
    expect(welcome.services[DEMO_BACKEND.service]).toMatchObject({ state: 'online' });
    const line = await waitUntil(() => logLineWith(host, IMPOSTOR_ID), '日志里记下冒名的插件');
    expect(line).toContain(`插件 ${IMPOSTOR_ID} 的清单里没有声明提供服务 ${DEMO_BACKEND.service}`);
  });

  test('apply 抛错的插件：日志写明原因，别的插件照常', async () => {
    await waitUntil(() => logLineWith(host, BROKEN.message), '日志里记下抛错的插件');
    expect(welcome.services[DEMO_BACKEND.service]).toMatchObject({ state: 'online' });
  });

  test('插件仓里装的插件带插件 id 的服务：方法调得通，话题订得上、增量照推', async () => {
    const subscription = nextId('count');
    client.send({ t: 'sub', id: subscription, topic: `${DEMO_BACKEND.service}.count`, args: {} });
    const opening = await client.next(frameOf('sub.open', subscription));
    const before = countSchema.parse(opening.data).count;

    const response = await call(client, `${DEMO_BACKEND.service}.increment`, {});

    expect(response.result).toEqual({ ok: true, output: { count: before + 1 } });
    const event = await client.next(frameOf('sub.event', subscription));
    expect(event.data).toEqual({ count: before + 1 });
    client.send({ t: 'unsub', id: subscription });
  });

  test('停用：注册表推撤掉、服务撤掉；启用回来又登记上（需求 0254 A11）', async () => {
    const subscription = nextId('registry');
    client.send({ t: 'sub', id: subscription, topic: REGISTRY_TOPIC, args: {} });
    const opening = await client.next(frameOf('sub.open', subscription));
    expect(entryIn(registryTopic.snapshot.parse(opening.data), DEMO_BACKEND.id)).toBeDefined();
    await callOk(client, 'openatelier.shell/plugins.setEnabled', {
      id: DEMO_BACKEND.id,
      enabled: false,
    });
    await nextRegistryChange(client, subscription, ({ removed }) =>
      removed.includes(DEMO_BACKEND.id),
    );
    const stopped = await call(client, `${DEMO_BACKEND.service}.increment`, {});
    expect(stopped.result.ok).toBe(false);

    await callOk(client, 'openatelier.shell/plugins.setEnabled', {
      id: DEMO_BACKEND.id,
      enabled: true,
    });
    await nextRegistryChange(client, subscription, ({ changed }) =>
      changed.some((entry) => entry.id === DEMO_BACKEND.id),
    );
    // 登记回来、代码没跑：再要一次才起
    await activatePlugins(client, [DEMO_BACKEND.id]);
    const restarted = await call(client, `${DEMO_BACKEND.service}.increment`, {});
    expect(restarted.result.ok).toBe(true);
    client.send({ t: 'unsub', id: subscription });
  });
});

test(
  '安全模式起的 host：个人插件不登记，welcome 写明',
  async () => {
    const home = await labHome();
    const host = await startHostProcess({
      entry: LAB_ENTRY,
      home,
      env: { OPENATELIER_SAFE_MODE: '1' },
    });
    try {
      const { client, welcome } = await openClient(host);
      expect(welcome.safeMode).toBe(true);
      expect(entryIn(welcome.plugins, DEMO_BACKEND.id)).toBeUndefined();
      expect(welcome.services[DEMO_BACKEND.service]).toBeUndefined();
      client.close();
    } finally {
      await host.stop();
      await removePluginHome(home);
    }
  },
  HOST_START_TIMEOUT_MS,
);

test(
  '插件仓的 installed.json 读盘出错：host 照常起，这次不登记插件仓里的插件，日志写明',
  async () => {
    const home = await labHome();
    const installedFile = installedFileOf(home);
    await rm(installedFile);
    // 换成同名目录：读它是 EISDIR，跟没权限一样是读盘出错，不是「内容坏了」
    await mkdir(installedFile);
    const host = await startHostProcess({ entry: LAB_ENTRY, home });
    try {
      const { client, welcome } = await openClient(host);
      expect(entryIn(welcome.plugins, DEMO_BACKEND.id)).toBeUndefined();
      expect(welcome.services[DEMO_BACKEND.service]).toBeUndefined();
      const line = await waitUntil(
        () => logLineWith(host, '整理插件仓出错'),
        '日志里记下插件仓读不出',
      );
      expect(line).toContain('EISDIR');
      client.close();
    } finally {
      await host.stop();
      await removePluginHome(home);
    }
  },
  HOST_START_TIMEOUT_MS,
);

test(
  '插件仓的 installed.json 内容读不出（需求 0278）：从空的重来，插件仓里的插件不登记，「界面插件」顶上出一条 store-reset',
  async () => {
    const home = await labHome();
    // 格式号对不上：跟 0268 以前缺 step 的 fallback 一样是内容读不出，不是读盘出错
    await writeFile(installedFileOf(home), '{"format": 0, "plugins": {}, "uninstalled": {}}');
    const host = await startHostProcess({ entry: LAB_ENTRY, home });
    try {
      const { client, welcome } = await openClient(host);
      expect(entryIn(welcome.plugins, DEMO_BACKEND.id)).toBeUndefined();
      const watch = await watchPlugins(client);
      const codes = watch.list().notices.map(({ problem }) => problem.code);
      expect(codes).toContain('store-reset');
      // 旧的那份进了废纸篓：数据目录里不再是它（没有种子时也不一定写新的）
      const left = await readFile(installedFileOf(home), 'utf8').catch(() => '');
      expect(left).not.toContain('"format": 0');
      client.close();
    } finally {
      await host.stop();
      await removePluginHome(home);
    }
  },
  HOST_START_TIMEOUT_MS,
);

test(
  '这个软件要哪些角色从安装包带的种子算（需求 0279）：种子担画布、设置，一个都没装上，版本组照样要这两个',
  async () => {
    const home = await labHome();
    const seedsRoot = await mkdtemp(join(tmpdir(), 'oa-seeds-'));
    const seedsDirectory = join(seedsRoot, '种子 目录');
    // 种子清单用这台测试 host 认的钥匙签；包是另一把钥匙签的，装不上，正好是「缺」
    await writeSeeds(
      seedsDirectory,
      [
        { id: 'openatelier.test-settings', version: '0.1.0-beta', uiRole: 'settings' },
        { id: 'openatelier.test-canvas', version: '0.1.0-beta', uiRole: 'canvas' },
      ],
      { privateKeyPem: TEST_SIGNING_KEY_PEM },
    );
    const host = await startHostProcess({
      entry: LAB_ENTRY,
      home,
      env: { ...testTrustEnvironmentOf(), OPENATELIER_SEEDS_DIRECTORY: seedsDirectory },
    });
    try {
      const client = await connectProtocolClient(host.url);
      const reply = await client.hello(host.credential, undefined, 'window-1');
      expect(reply.t).toBe('welcome');
      const uiGroup = reply.t === 'welcome' ? reply.uiGroup : undefined;
      expect(uiGroup?.requiredRoles).toEqual(['canvas', 'settings']);
      expect(uiGroup?.plugins).toEqual([]);
      client.close();
    } finally {
      await host.stop();
      await rm(seedsRoot, { recursive: true, force: true });
      await removePluginHome(home);
    }
  },
  HOST_START_TIMEOUT_MS,
);

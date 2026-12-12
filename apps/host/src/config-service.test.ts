// 配置服务的 host 契约测试（需求 0050）：经协议帧订阅、改配置，真实进程、进程内各跑一遍。
// 文件怎么读、怎么写的细节由 host-core 里 config/ 的单测验。
import { lstat, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  configStateSchema,
  pluginsContract,
  wireName,
  type ConfigChange,
  type HostFrame,
} from '@openatelier/sdk';
import { connectProtocolClient, frameOf, PLUGIN_SOURCES } from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  startExampleHostInProcess,
  startExampleHostProcess,
  type ExampleHost,
} from './testing/example-hosts.ts';
import { call, callOk, nextId, openClient } from './testing/protocol-session.ts';
import { errorCodeOf } from './testing/fs-connection.ts';

const HOST_START_TIMEOUT_MS = 30_000;

const HOSTS: readonly [string, () => Promise<ExampleHost>][] = [
  ['真实进程', () => startExampleHostProcess()],
  ['进程内', () => startExampleHostInProcess()],
];
// 插件配置那一组：插件仓里放着现打包的 config-toggle（它的 shared 声明配置分类 alice.config-toggle）
const HOSTS_WITH_CARDS: readonly [string, () => Promise<ExampleHost>][] = [
  ['真实进程', () => startExampleHostProcess([PLUGIN_SOURCES.configToggle])],
  ['进程内', () => startExampleHostInProcess({ plugins: [PLUGIN_SOURCES.configToggle] })],
];
const REGISTRY_TOPIC = wireName(pluginsContract, 'registry');

type StateFrame = Extract<HostFrame, { t: 'sub.open' | 'sub.event' }>;

/** 一个连着 `host` 的客户端：订一类配置、改配置。 */
async function connectConfig(host: ExampleHost) {
  const client = await connectProtocolClient(host.url);
  const welcome = await client.hello(host.credential);
  if (welcome.t !== 'welcome') {
    throw new Error(`握手被拒：${welcome.reason}`);
  }
  let sequence = 0;
  const nextRequestId = (): string => {
    sequence += 1;
    return `config-${sequence}`;
  };
  return {
    client,
    welcome,
    /** 订一类配置，返回取下一份（第一份是开场）的函数。 */
    subscribe(category: string) {
      const id = nextRequestId();
      client.send({ t: 'sub', id, topic: 'openatelier.shell/config.values', args: { category } });
      const isState = (frame: HostFrame): frame is StateFrame =>
        (frame.t === 'sub.open' || frame.t === 'sub.event') && frame.id === id;
      return async () => configStateSchema.parse((await client.next(isState)).data);
    },
    async update(category: string, changes: readonly ConfigChange[]) {
      const id = nextRequestId();
      client.send({
        t: 'req',
        id,
        method: 'openatelier.shell/config.update',
        input: { category, changes },
      });
      return (await client.next(frameOf('res', id))).result;
    },
    async subscribeError(category: string) {
      const id = nextRequestId();
      client.send({ t: 'sub', id, topic: 'openatelier.shell/config.values', args: { category } });
      return (await client.next(frameOf('sub.closed', id))).error?.code;
    },
  };
}

describe.each(HOSTS)('配置服务（%s）', (_label, startHost) => {
  let host: ExampleHost;

  beforeAll(async () => {
    host = await startHost();
  }, HOST_START_TIMEOUT_MS);

  afterAll(async () => {
    await host.stop();
  });

  test('手改文件推给订阅方；一个客户端改了，别的都拿到，文件里的注释还在', async () => {
    const first = await connectConfig(host);
    const second = await connectConfig(host);
    expect(first.welcome.services['openatelier.shell/config']).toMatchObject({ state: 'online' });
    const nextForFirst = first.subscribe('general');
    const nextForSecond = second.subscribe('general');
    expect(await nextForFirst()).toEqual({ values: {}, problems: [] });
    expect(await nextForSecond()).toEqual({ values: {}, problems: [] });

    const file = join(host.home, 'config', 'general.json');
    await writeFile(file, '{\n  // 手改的\n  "language": "en"\n}\n');
    expect(await nextForFirst()).toEqual({ values: { language: 'en' }, problems: [] });
    expect(await nextForSecond()).toEqual({ values: { language: 'en' }, problems: [] });

    const updated = await first.update('general', [
      { op: 'set', path: ['startup'], value: 'first-canvas' },
      { op: 'remove', path: ['language'] },
    ]);
    expect(updated).toEqual({ ok: true, output: {} });
    expect(await nextForFirst()).toEqual({ values: { startup: 'first-canvas' }, problems: [] });
    expect(await nextForSecond()).toEqual({ values: { startup: 'first-canvas' }, problems: [] });
    expect(await readFile(file, 'utf8')).toContain('// 手改的');
  });

  test('值不合规则回 INVALID_INPUT，没有这一类回 NOT_FOUND', async () => {
    const connection = await connectConfig(host);
    const changes: ConfigChange[] = [{ op: 'set', path: ['language'], value: 'fr' }];
    expect(errorCodeOf(await connection.update('general', changes))).toBe('INVALID_INPUT');
    expect(errorCodeOf(await connection.update('secrets', changes))).toBe('NOT_FOUND');
    expect(await connection.subscribeError('secrets')).toBe('NOT_FOUND');
  });

  test('配置文件是软链接：改的是它指着的文件，链接还在', async () => {
    const dotfiles = join(host.userHome, 'dotfiles');
    await mkdir(dotfiles);
    const target = join(dotfiles, 'keys.json');
    await writeFile(target, '{}\n');
    const link = join(host.home, 'config', 'keybindings.json');
    await symlink(target, link);
    const connection = await connectConfig(host);
    const path = ['overrides', 'mac', 'shell:closeTab'];
    const result = await connection.update('keybindings', [{ op: 'set', path, value: [] }]);
    expect(result.ok).toBe(true);
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(JSON.parse(await readFile(target, 'utf8'))).toEqual({
      overrides: { mac: { 'shell:closeTab': [] } },
    });
  });
});

describe.each(HOSTS_WITH_CARDS)('插件配置生命周期（%s，0109、0242）', (_label, startHost) => {
  test('停用 reset 订阅且文件保留，重订 NOT_FOUND，再启用读回', async () => {
    const host = await startHost();
    const { client } = await openClient(host);
    const category = 'alice.config-toggle';
    try {
      expect(
        (
          await call(client, 'openatelier.shell/config.update', {
            category,
            changes: [{ op: 'set', path: ['isOn'], value: true }],
          })
        ).result.ok,
      ).toBe(true);
      const id = nextId('plugin-config');
      client.send({ t: 'sub', id, topic: 'openatelier.shell/config.values', args: { category } });
      expect((await client.next(frameOf('sub.open', id))).data).toMatchObject({
        values: { isOn: true },
      });
      await callOk(client, 'openatelier.shell/plugins.setEnabled', {
        id: category,
        enabled: false,
      });
      await client.next(frameOf('sub.reset', id));
      const retry = nextId('plugin-config');
      client.send({
        t: 'sub',
        id: retry,
        topic: 'openatelier.shell/config.values',
        args: { category },
      });
      expect((await client.next(frameOf('sub.closed', retry))).error?.code).toBe('NOT_FOUND');
      expect(
        JSON.parse(
          await readFile(join(host.home, 'config', 'plugins', `${category}.json`), 'utf8'),
        ),
      ).toMatchObject({ isOn: true });
      const registry = nextId('registry');
      client.send({ t: 'sub', id: registry, topic: REGISTRY_TOPIC, args: {} });
      await client.next(frameOf('sub.open', registry));
      await callOk(client, 'openatelier.shell/plugins.setEnabled', { id: category, enabled: true });
      // 注册表推回它的时候，它的 shared 已经起好、配置分类登记回去了，再去订
      for (;;) {
        const event = await client.next(frameOf('sub.event', registry));
        const { changed } = pluginsContract.topics.registry.event.parse(event.data);
        if (changed.some((entry) => entry.id === category)) {
          break;
        }
      }
      const resumed = nextId('plugin-config');
      client.send({
        t: 'sub',
        id: resumed,
        topic: 'openatelier.shell/config.values',
        args: { category },
      });
      expect((await client.next(frameOf('sub.open', resumed))).data).toMatchObject({
        values: { isOn: true },
      });
    } finally {
      client.close();
      await host.stop();
    }
  });
});

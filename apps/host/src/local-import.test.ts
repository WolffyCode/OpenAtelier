// 本地导入（需求 0256，〔服务〕层，设计第 10.9 节）：插件现打成包、放在带中文和空格的目录里，起真实的 host 进程（数据目录
// 也带中文和空格），经协议调内核服务 `openatelier.shell/plugins` 的 `importLocal`。七种比较结果、每种拒法的单测在 host-core
// 的 market/local-import.test.ts。
import { copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { placePluginPackage } from '@openatelier/host-core/place-package';
import { pluginsContract, wireName } from '@openatelier/protocol';
import {
  ECHO_CARD_V2,
  ECHO_SERVICE_V2,
  PLUGIN_SOURCES,
  type PluginOverlay,
  type ProtocolClient,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  installedIn,
  packPlugin,
  scratchPluginHome,
  startPluginMarket,
  startPluginStoreHost,
} from './testing/plugin-store-hosts.ts';
import {
  callPlugins,
  cardFor,
  settled,
  watchPlugins,
  type PluginWatch,
} from './testing/plugin-watch.ts';
import { call, callOk, openClient } from './testing/protocol-session.ts';

// 包要构建、跑一遍记录子进程，再起真实进程
const TEST_TIMEOUT_MS = 180_000;
const ECHO_METHOD = 'openatelier.test-echo/echo.echo';
const SERVICE = 'openatelier.test-echo';
const CARD = 'openatelier.test-echo-card';
const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';
const GREETERS_LINE = '往「回声的说法：把字换个说法再还回去」里插了东西';

interface Packages {
  readonly directory: string;
  readonly service: string;
  readonly card: string;
  readonly cardV2: string;
  /** 回声卡不签名：`openatelier.` 开头没有我们的签名。 */
  readonly impostor: string;
  readonly greeterNew: string;
  readonly greeterPlain: string;
  readonly greeterTakes: string;
  readonly badge: string;
}

let packages: Packages;

beforeAll(async () => {
  const directory = await mkdtemp(join(tmpdir(), 'oa-import-packages-'));
  const signed = (
    name: string,
    build: { source: string; version: string; overlay?: PluginOverlay },
  ) => packPlugin(join(directory, name), { ...build, isSigned: true });
  const unsigned = (name: string, source: string) =>
    packPlugin(join(directory, name), { source, version: V1, isSigned: false });
  packages = {
    directory,
    service: await signed('service', {
      source: PLUGIN_SOURCES.echoService,
      version: V2,
      overlay: ECHO_SERVICE_V2,
    }),
    card: await signed('card-1', { source: PLUGIN_SOURCES.echoCard, version: V1 }),
    cardV2: await signed('card-2', {
      source: PLUGIN_SOURCES.echoCard,
      version: V2,
      overlay: ECHO_CARD_V2,
    }),
    impostor: await unsigned('impostor', PLUGIN_SOURCES.echoCard),
    greeterNew: await unsigned('greeter-new', PLUGIN_SOURCES.greeterNew),
    greeterPlain: await unsigned('greeter-plain', PLUGIN_SOURCES.greeterPlain),
    greeterTakes: await unsigned('greeter-takes', PLUGIN_SOURCES.greeterTakes),
    badge: await unsigned('badge', PLUGIN_SOURCES.badge),
  };
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await rm(packages.directory, { recursive: true, force: true });
});

/** 把包拷进这台「电脑」的「下载/我的 插件/」下（路径带中文和空格，验收 33 的导入那半），回拷过去的路径。 */
async function inDownloads(home: string, file: string, name: string): Promise<string> {
  const target = join(dirname(home), '下载', '我的 插件', name);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(file, target);
  return target;
}

interface ImportHost {
  readonly home: string;
  readonly client: ProtocolClient;
  readonly watch: PluginWatch;
}

// 插件仓里先放好回声服务 v2（转正了）和回声卡 v1，不经市场；起 host、订列表和卡
async function hostWithEchoPlugins(): Promise<ImportHost> {
  const { home } = await scratchPluginHome();
  await placePluginPackage(home, packages.service, { isProven: true });
  await placePluginPackage(home, packages.card);
  const host = await startPluginStoreHost(home);
  const { client } = await openClient(host);
  return { home, client, watch: await watchPlugins(client) };
}

function importOf(client: ProtocolClient, path: string): Promise<unknown> {
  return callPlugins(client, 'importLocal', { source: { kind: 'path', path } });
}

// 导入、等卡、确认、等换上 `expected` 这一版
async function importConfirmed(
  context: ImportHost,
  path: string,
  expected: { readonly id: string; readonly version: string },
) {
  const { client, watch } = context;
  const card = await cardFor(watch, importOf(client, path));
  await callPlugins(client, 'confirm', { cardId: card.id, unchecked: [] });
  await watch.until(() => settled(watch, expected.id, expected.version));
  return card;
}

function zhOf(text: unknown): unknown {
  return typeof text === 'object' && text !== null ? Reflect.get(text, 'zh-CN') : text;
}

describe('本地导入（真实 host 进程）', () => {
  test(
    'B1、B6（验收 18、33）：市场装的回声卡 v1，从「下载/我的 插件/」导入 v2：卡上「升级」，换上以后来源是本地，内容和包都在',
    async () => {
      const market = await startPluginMarket();
      await market.publish([
        { id: SERVICE, file: packages.service },
        { id: CARD, file: packages.card },
      ]);
      const { home } = await scratchPluginHome();
      const host = await startPluginStoreHost(home, market);
      const { client } = await openClient(host);
      const watch = await watchPlugins(client);
      await callPlugins(client, 'check', {});
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
      const installCard = await cardFor(watch, callPlugins(client, 'install', { ids: [CARD] }));
      await callPlugins(client, 'confirm', { cardId: installCard.id, unchecked: [] });
      await watch.until(() => settled(watch, CARD, V1));
      const kept = join(home, 'state', CARD, 'kept.json');
      await mkdir(dirname(kept), { recursive: true });
      await writeFile(kept, '{}');
      const path = await inDownloads(home, packages.cardV2, '回声卡 v2.oaplugin');

      const card = await importConfirmed({ home, client, watch }, path, { id: CARD, version: V2 });

      expect(card.items).toEqual([
        expect.objectContaining({
          reason: 'asked',
          change: 'import',
          current: V1,
          imported: { comparison: 'upgrade', path },
          plugin: expect.objectContaining({ id: CARD, kind: 'official', version: V2 }),
        }),
      ]);
      expect(card.problems).toEqual([]);
      expect(watch.plugin(CARD)).toMatchObject({
        origin: 'local',
        version: V2,
        previousVersion: V1,
      });
      const installed = await installedIn(home);
      expect(installed.plugins[CARD]?.current.version).toBe(V2);
      expect(await stat(kept)).toBeDefined();
      expect(await readdir(dirname(path))).toEqual(['回声卡 v2.oaplugin']);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'B2（验收 22）：导入个人插件「悄悄说」：卡上新装、个人、两句信任说明、插口子那一行；装上以后列表里是个人 · 本地',
    async () => {
      const context = await hostWithEchoPlugins();
      const path = await inDownloads(context.home, packages.greeterNew, '悄悄说.oaplugin');

      const card = await importConfirmed(context, path, { id: 'tester.greeter-new', version: V1 });

      const [item] = card.items;
      expect(item).toMatchObject({
        change: 'import',
        imported: { comparison: 'new', path },
        plugin: { id: 'tester.greeter-new', kind: 'personal' },
        trust: ['host-code', 'not-official'],
      });
      expect(item?.capabilities.map(({ text }) => zhOf(text))).toContain(GREETERS_LINE);
      expect(context.watch.plugin('tester.greeter-new')).toMatchObject({
        kind: 'personal',
        origin: 'local',
      });
      context.client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'B3（验收 23、24）：tester.badge、tester.greeter-plain 卡上写清哪个口子、撞了谁，确认回 INVALID_INPUT，插件仓没变',
    async () => {
      const context = await hostWithEchoPlugins();
      const { client, watch, home } = context;
      const badge = await cardFor(
        watch,
        importOf(client, await inDownloads(home, packages.badge, 'badge.oaplugin')),
      );
      const plain = await cardFor(
        watch,
        importOf(client, await inDownloads(home, packages.greeterPlain, 'plain.oaplugin')),
      );

      expect(badge.problems).toEqual([
        {
          id: 'tester.badge',
          problem: expect.objectContaining({
            code: 'extension-rejected',
            params: expect.objectContaining({ point: `${CARD}/badges` }),
          }),
        },
      ]);
      expect(plain.problems).toEqual([
        {
          id: 'tester.greeter-plain',
          problem: {
            code: 'extension-rejected',
            params: expect.objectContaining({
              point: `${SERVICE}/greeters`,
              entry: 'plain',
              by: SERVICE,
            }),
          },
        },
      ]);
      for (const card of [badge, plain]) {
        const confirmation = await call(client, wireName(pluginsContract, 'confirm'), {
          cardId: card.id,
          unchecked: [],
        });
        expect(confirmation.result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
      }
      expect(Object.keys((await installedIn(home)).plugins).toSorted()).toEqual([SERVICE, CARD]);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'B3（验收 25）：tester.greeter-takes 卡上单列一行高风险「会顶替内置的 回声服务」，确认以后装上，plain 叫醒的是它',
    async () => {
      const context = await hostWithEchoPlugins();
      const path = await inDownloads(context.home, packages.greeterTakes, 'takes.oaplugin');

      const card = await importConfirmed(context, path, {
        id: 'tester.greeter-takes',
        version: V1,
      });

      expect(card.problems).toEqual([]);
      expect(card.items[0]?.capabilities).toContainEqual(
        expect.objectContaining({
          risk: 'high',
          text: expect.objectContaining({ 'zh-CN': '会顶替内置的 回声服务' }),
        }),
      );
      expect(
        await callOk(context.client, ECHO_METHOD, { text: '你好', greeter: 'plain' }),
      ).toMatchObject({ text: '顶替：你好', by: 'tester.greeter-takes' });
      context.client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'B5：openatelier. 开头没签名的包：不出卡，列表出 import-rejected（impostor），什么都没变、包还在',
    async () => {
      const context = await hostWithEchoPlugins();
      const { client, watch, home } = context;
      const path = await inDownloads(home, packages.impostor, '假的回声卡.oaplugin');

      await importOf(client, path);

      const notice = await watch.until(() =>
        watch.list().notices.find(({ problem }) => problem.code === 'import-rejected'),
      );
      expect(notice.pluginId).toBeUndefined();
      expect(notice.problem.params).toMatchObject({ cause: 'impostor' });
      expect(watch.cards()).toEqual([]);
      expect((await installedIn(home)).plugins[CARD]?.current.version).toBe(V1);
      expect(await readdir(dirname(path))).toEqual(['假的回声卡.oaplugin']);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );
});

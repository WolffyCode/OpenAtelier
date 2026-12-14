// 装上、更新、退回、撤回、卸载（需求 0254，〔服务〕层，设计第 10.4、10.6、14.3 节）：插件现打成包，起真实的 host 进程，经协议调
// 内核服务 `openatelier.shell/plugins`。
import { chmod, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { installedFileOf, placePluginPackage } from '@openatelier/host-core/place-package';
import {
  pluginLogSchema,
  pluginsContract,
  registryEntrySchema,
  wireName,
  type ConfirmCard,
} from '@openatelier/protocol';
import {
  combineOverlays,
  ECHO_CARD_V2,
  ECHO_CARD_V3,
  ECHO_SERVICE_V2,
  ECHO_SERVICE_V3,
  PLUGIN_SOURCES,
  type PluginOverlay,
  type ProtocolClient,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import { z } from 'zod';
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
  operationIdOf,
  settled,
  watchPlugins,
  type PluginWatch,
} from './testing/plugin-watch.ts';
import { holdPlugins, releasePlugins } from './launcher.ts';
import { call, callOk, openClient, openSubscription } from './testing/protocol-session.ts';
import { trashedNamesOf, trashedPathOf } from './testing/test-trash.ts';

// 包要构建、跑一遍记录子进程，再起真实进程
const TEST_TIMEOUT_MS = 180_000;
const ECHO_METHOD = 'openatelier.test-echo/echo.echo';
const VERSION = '0.1.0-beta';
const SERVICE = 'openatelier.test-echo';
const CARD = 'openatelier.test-echo-card';
const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';
const V3 = '0.3.0-beta';
const BAD_TAKES_VERSION = '0.2.1-beta';
const GREETERS_LINE = '往「回声的说法：把字换个说法再还回去」里插了东西';
const REGISTRY_TOPIC = wireName(pluginsContract, 'registry');
const TRY_INSTALL = '试装';
const PROBE_ANCHOR = '        const id = greeter ?? PLAIN_GREETER;';
const SLOW_IMPORT_ANCHOR = "import { createTicks } from './ticker.ts';";
/** 慢起的回声服务等到数据目录里有这个文件才往下起：测试问完 host.sock 再放它，不靠时间。 */
const SLOW_START_RELEASE_FILE = 'slow-start-release';
const APP_UPDATING_NOTICE = 'app-updating';
/** 下载发到这里就卡住或断开，测取消和接着下。 */
const CUT_BYTES = 1000;

/**
 * 回声服务 v2 的一个测试版：后台部分的模块顶层等到数据目录里出现 {@link SLOW_START_RELEASE_FILE} 才往下走（`apply` 只能
 * 同步，等只能放在 import 里）。系统插件换上要等它起好，换上这一步就一直占着，测试问完 host.sock 再放行（需求 0258：软件换包前
 * 关插件队列回 busy）。打包时记录登记的子进程不带数据目录（只继承几个变量），不等。
 */
const SLOW_START: PluginOverlay = combineOverlays(ECHO_SERVICE_V2, {
  'src/host/index.ts': (original) => {
    if (!original.includes(SLOW_IMPORT_ANCHOR)) {
      throw new Error(`回声服务改了，覆盖的锚点找不到：${SLOW_IMPORT_ANCHOR}`);
    }
    return original.replace(SLOW_IMPORT_ANCHOR, () =>
      [
        SLOW_IMPORT_ANCHOR,
        '',
        'interface TestProcess {',
        '  readonly env: Record<string, string | undefined>;',
        '  getBuiltinModule(id: string): { existsSync(path: string): boolean };',
        '}',
        'const testProcess = (globalThis as { process?: TestProcess }).process;',
        "const runningHome = testProcess?.env['OPENATELIER_HOME'];",
        'if (testProcess !== undefined && runningHome !== undefined) {',
        "  const fs = testProcess.getBuiltinModule('node:fs');",
        `  while (!fs.existsSync(\`\${runningHome}/${SLOW_START_RELEASE_FILE}\`)) {`,
        '    await new Promise((resolve) => setTimeout(resolve, 50));',
        '  }',
        '}',
      ].join('\n'),
    );
  },
});

/**
 * 回声服务的一个测试版：后台部分在 `requires` 里写上内核的插件服务，`echo` 收到「试装」时经自己的门面调 `install`、再调
 * `reinstall`（需求 0260），把两个结果（成了，或者错误码）用空格连起来当回声还回来。
 */
const INSTALL_PROBE: PluginOverlay = {
  'plugin.json': (original) => {
    const manifest: { requires: { services: Record<string, string> } } = JSON.parse(original);
    manifest.requires.services['openatelier.shell/plugins'] = '1.0';
    return `${JSON.stringify(manifest, null, 2)}\n`;
  },
  'src/host/index.ts': (original) => {
    if (!original.includes(PROBE_ANCHOR)) {
      throw new Error(`回声服务改了，覆盖的锚点找不到：${PROBE_ANCHOR}`);
    }
    return original.replace(
      PROBE_ANCHOR,
      () => `        if (text === '${TRY_INSTALL}') {
          const plugins = ctx.services.use('openatelier.shell/plugins');
          const outcomeOf = (call: Promise<unknown>) =>
            call.then(
              () => '调到了',
              (error: unknown) => String((error as { code?: unknown }).code),
            );
          const installed = await outcomeOf(plugins.call('install', { ids: [] }));
          const reinstalled = await outcomeOf(plugins.call('reinstall', { id: 'openatelier.test-echo' }));
          return { text: \`\${installed} \${reinstalled}\`, by: 'probe', version: ctx.self.version, startedAt };
        }
${PROBE_ANCHOR}`,
    );
  },
};

test(
  '出入第 8 条：系统插件的后台部分写了 requires 也调不到要亲手点的 install、reinstall（需求 0260），回 PERMISSION_DENIED',
  async () => {
    const { home, packages } = await scratchPluginHome();
    const probe = await packPlugin(packages, {
      source: PLUGIN_SOURCES.echoService,
      version: VERSION,
      overlay: INSTALL_PROBE,
      isSigned: true,
    });
    await placePluginPackage(home, probe, { isProven: true });
    const host = await startPluginStoreHost(home);
    const { client } = await openClient(host);

    expect(await callOk(client, ECHO_METHOD, { text: TRY_INSTALL })).toMatchObject({
      text: 'PERMISSION_DENIED PERMISSION_DENIED',
      by: 'probe',
    });
    client.close();
  },
  TEST_TIMEOUT_MS,
);

interface EchoPackages {
  readonly service: {
    readonly v1: string;
    readonly v2: string;
    readonly v3: string;
    /** v2 加上「后台部分起来要等几秒」。 */
    readonly slowV2: string;
  };
  readonly card: {
    readonly v1: string;
    readonly v2: string;
    readonly v3: string;
    readonly badTakes: string;
  };
  readonly personal: string;
}

/** 回声卡 v2 往「回声的说法」里插的 loud 写了 `takes`，指的插件不在：装的时候要拒（A7）。 */
const BAD_TAKES: PluginOverlay = combineOverlays(ECHO_CARD_V2, {
  'plugin.json': (original) => {
    const anchor = '"id": "loud"';
    if (!original.includes(anchor)) {
      throw new Error(`回声卡 v2 改了，覆盖的锚点找不到：${anchor}`);
    }
    return original.replace(anchor, () => `${anchor}, "takes": "openatelier.nobody"`);
  },
});

let echoPackages: EchoPackages;
let packagesDirectory: string;

beforeAll(async () => {
  packagesDirectory = await mkdtemp(join(tmpdir(), 'oa-operations-packages-'));
  const pack = (
    name: string,
    build: { readonly source: string; readonly version: string; readonly overlay?: PluginOverlay },
  ) => packPlugin(join(packagesDirectory, name), { ...build, isSigned: true });
  const service = PLUGIN_SOURCES.echoService;
  const card = PLUGIN_SOURCES.echoCard;
  echoPackages = {
    service: {
      v1: await pack('service-1', { source: service, version: V1 }),
      v2: await pack('service-2', { source: service, version: V2, overlay: ECHO_SERVICE_V2 }),
      v3: await pack('service-3', { source: service, version: V3, overlay: ECHO_SERVICE_V3 }),
      slowV2: await pack('service-slow', { source: service, version: V2, overlay: SLOW_START }),
    },
    card: {
      v1: await pack('card-1', { source: card, version: V1 }),
      v2: await pack('card-2', { source: card, version: V2, overlay: ECHO_CARD_V2 }),
      v3: await pack('card-3', { source: card, version: V3, overlay: ECHO_CARD_V3 }),
      badTakes: await pack('card-bad', {
        source: card,
        version: BAD_TAKES_VERSION,
        overlay: BAD_TAKES,
      }),
    },
    personal: await packPlugin(join(packagesDirectory, 'personal'), {
      source: PLUGIN_SOURCES.greeterNew,
      version: V1,
      isSigned: false,
    }),
  };
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await rm(packagesDirectory, { recursive: true, force: true });
});

// 回声卡存的状态：更新、退回都不动它（只有格式变了才回到默认，两个回声夹具的格式没变）
async function keptStateOf(home: string): Promise<string> {
  const file = join(home, 'state', CARD, 'kept.json');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, '{}');
  return file;
}

describe('从市场装（真实 host 进程，假 GitHub）', () => {
  test(
    'A1（验收 4）：装回声卡 v1，卡上写要一起装回声服务；确认后不重启：回声服务在跑，回声卡已登记、代码没跑',
    async () => {
      const market = await startPluginMarket();
      await market.publish([
        { id: SERVICE, file: echoPackages.service.v1 },
        { id: CARD, file: echoPackages.card.v1 },
      ]);
      const { home } = await scratchPluginHome();
      const host = await startPluginStoreHost(home, market);
      const { client } = await openClient(host);
      const watch = await watchPlugins(client);
      await callPlugins(client, 'check', {});
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);

      const card = await cardFor(watch, callPlugins(client, 'install', { ids: [CARD] }));

      expect(card.items.map(({ plugin, reason, change }) => [plugin.id, reason, change])).toEqual([
        [CARD, 'asked', 'install'],
        [SERVICE, 'required', 'install'],
      ]);
      expect(card.problems).toEqual([]);
      // 回声卡 v1 带 shared.js：也会在这台电脑上跑代码（设计第 5.6 节）
      expect(card.items[0]?.trust).toEqual(['page-code', 'host-code']);
      await callPlugins(client, 'confirm', { cardId: card.id, unchecked: [] });
      await watch.until(() => settled(watch, CARD, V1));
      await watch.until(() => (watch.plugin(SERVICE)?.activation === 'active' ? true : undefined));
      expect(watch.plugin(CARD)).toMatchObject({ state: 'running', activation: 'registered' });
      expect(watch.cards()).toEqual([]);
      expect(await callOk(client, ECHO_METHOD, { text: '在吗' })).toMatchObject({ text: '在吗' });
      const installed = await installedIn(home);
      expect(installed.plugins[CARD]?.current.version).toBe(V1);
      expect(installed.plugins[SERVICE]?.current.version).toBe(V1);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );
});

interface MarketHost {
  readonly home: string;
  readonly host: Awaited<ReturnType<typeof startPluginStoreHost>>;
  readonly client: ProtocolClient;
  readonly watch: PluginWatch;
  readonly market: Awaited<ReturnType<typeof startPluginMarket>>;
}

// 一个装着 `versions` 里那几版的 host：先发、装 v1 两个，再按需更新上去（走真的装、更新，确认过的能力指纹是真的）
async function marketHost(
  published: Parameters<MarketHost['market']['publish']>[0],
): Promise<MarketHost> {
  const market = await startPluginMarket();
  await market.publish(published);
  const { home } = await scratchPluginHome();
  const host = await startPluginStoreHost(home, market);
  const { client } = await openClient(host);
  const watch = await watchPlugins(client);
  await callPlugins(client, 'check', {});
  return { home, host, client, watch, market };
}

// 点一下、等卡、确认、等换完
async function confirmed(
  context: Pick<MarketHost, 'client' | 'watch'>,
  operation: Promise<unknown>,
  decision: { readonly unchecked?: readonly string[]; readonly shouldTrashData?: boolean } = {},
): Promise<ConfirmCard> {
  const { client, watch } = context;
  const card = await cardFor(watch, operation);
  await callPlugins(client, 'confirm', {
    cardId: card.id,
    unchecked: decision.unchecked ?? [],
    ...decision,
  });
  await watch.until(() =>
    card.items.every(({ plugin }) => watch.plugin(plugin.id)?.operation === undefined) &&
    !watch.cards().some(({ id }) => id === card.id)
      ? true
      : undefined,
  );
  return card;
}

async function checkAgain(context: MarketHost, version: string): Promise<void> {
  await callPlugins(context.client, 'check', {});
  await context.watch.until(() =>
    context.watch.plugin(CARD)?.latest?.version === version ? true : undefined,
  );
}

// 两个 v1 从市场装上了，市场上又发了两个 v2、检查过了（更新、退回、「情况变了」都从这里开始）
async function v1InstalledWithV2Published(): Promise<MarketHost> {
  const context = await marketHost([
    { id: SERVICE, file: echoPackages.service.v1 },
    { id: CARD, file: echoPackages.card.v1 },
  ]);
  const { client, watch, market } = context;
  await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
  await confirmed(context, callPlugins(client, 'install', { ids: [CARD] }));
  await market.publish([
    { id: SERVICE, file: echoPackages.service.v2 },
    { id: CARD, file: echoPackages.card.v2 },
  ]);
  await checkAgain(context, V2);
  return context;
}

async function generationOf(client: ProtocolClient, id: string): Promise<number> {
  const opened = await openSubscription(client, { topic: REGISTRY_TOPIC });
  const entries = z.array(registryEntrySchema).parse(opened.data);
  const entry = entries.find((candidate) => candidate.id === id);
  if (entry === undefined) {
    throw new Error(`${id} 没登记`);
  }
  return entry.generation;
}

describe('更新、坏版本、退回、卸载（真实 host 进程，假 GitHub）', () => {
  test(
    'A2、A3（验收 9、11、13）：发了 v2，检查发现新版本；更新回声卡：再确认多出来的能力、有插口子那一行、要一起更新回声服务；loud 叫醒回声卡的后台部分',
    async () => {
      const context = await v1InstalledWithV2Published();
      const { client, watch } = context;
      expect(watch.plugin(SERVICE)?.latest?.version).toBe(V2);
      expect(watch.plugin(SERVICE)?.hasUpdate).toBe(true);
      expect(watch.plugin(CARD)?.hasUpdate).toBe(true);
      const kept = await keptStateOf(context.home);

      const card = await confirmed(context, callPlugins(client, 'update', { ids: [CARD] }));

      expect((await stat(kept)).isFile()).toBe(true);

      const [cardItem, serviceItem] = card.items;
      expect(cardItem).toMatchObject({ reason: 'asked', change: 'update', current: V1 });
      expect(serviceItem).toMatchObject({
        reason: 'required',
        change: 'update',
        plugin: { id: SERVICE, version: V2 },
      });
      const fresh = cardItem?.capabilities.filter(({ isNew }) => isNew) ?? [];
      expect(fresh.map(({ text }) => text)).toContainEqual(
        expect.objectContaining({ 'zh-CN': GREETERS_LINE }),
      );
      expect(cardItem?.trust).toEqual(['page-code', 'host-code']);
      expect(watch.plugin(CARD)).toMatchObject({ version: V2, previousVersion: V1 });
      expect(watch.plugin(SERVICE)).toMatchObject({ version: V2, previousVersion: V1 });
      expect(await callOk(client, ECHO_METHOD, { text: 'hello', greeter: 'loud' })).toMatchObject({
        text: 'HELLO',
        by: CARD,
      });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A2（验收 12）：另一个空数据目录只装回声卡 v2，卡上写要一起装回声服务 v2',
    async () => {
      const context = await marketHost([
        { id: SERVICE, file: echoPackages.service.v2 },
        { id: CARD, file: echoPackages.card.v2 },
      ]);
      const { client, watch } = context;
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
      const card = await cardFor(watch, callPlugins(client, 'install', { ids: [CARD] }));
      expect(card.items.map(({ plugin, reason }) => [plugin.id, plugin.version, reason])).toEqual([
        [CARD, V2, 'asked'],
        [SERVICE, V2, 'required'],
      ]);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A4（验收 15）：回声服务 v3 起不来自动换回 v2、提示、不再推 v3；回声卡 v3 起不来停用、不自动退，重新加载、回到上一个版本能用；撤回后提示',
    async () => {
      const context = await marketHost([
        { id: SERVICE, file: echoPackages.service.v2 },
        { id: CARD, file: echoPackages.card.v2 },
      ]);
      const { client, watch, market, home } = context;
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
      await confirmed(context, callPlugins(client, 'install', { ids: [CARD] }));
      // 两个 v3 是同一个提交改的（流水线按 git 记录写进 changes）
      const changes = [{ version: V3, title: 'fix: 两个一起改', commit: 'c0ffee12' }];
      await market.publish([
        { id: SERVICE, file: echoPackages.service.v3, entry: (entry) => ({ ...entry, changes }) },
        { id: CARD, file: echoPackages.card.v3, entry: (entry) => ({ ...entry, changes }) },
      ]);
      await checkAgain(context, V3);

      // 回声卡 v3 作为「一起改过的」列在卡上，勾掉
      const serviceCard = await confirmed(
        context,
        callPlugins(client, 'update', { ids: [SERVICE] }),
        {
          unchecked: [CARD],
        },
      );
      expect(serviceCard.items.map(({ plugin, reason }) => [plugin.id, reason])).toContainEqual([
        CARD,
        'changedTogether',
      ]);
      const fellBack = await watch.until(() => watch.plugin(SERVICE)?.fallback);
      expect(fellBack).toMatchObject({ bad: V3, now: 'previous' });
      expect(watch.plugin(SERVICE)).toMatchObject({
        version: V2,
        skippedVersion: V3,
        hasUpdate: false,
      });
      expect(watch.list().notices.map(({ problem }) => problem.code)).toContain('fallback');

      await confirmed(context, callPlugins(client, 'update', { ids: [CARD] }));
      expect(watch.plugin(CARD)?.version).toBe(V3);
      // 页面起前端部分起不来：照页面内核那样报给 host
      const failed = { code: 'apply-failed' };
      const report = async () =>
        callPlugins(client, 'reportPageStart', {
          id: CARD,
          version: V3,
          generation: await generationOf(client, CARD),
          outcome: { failed },
        });
      await report();
      await watch.until(() =>
        watch.plugin(CARD)?.disabledReason === 'problem' ? true : undefined,
      );
      expect(watch.plugin(CARD)).toMatchObject({
        version: V3,
        isEnabled: false,
        state: 'disabled',
      });
      expect(watch.list().notices.map(({ problem }) => problem.code)).toContain(
        'disabled-by-problem',
      );
      // 看日志（需求 0257）：host 日志里「起不来，停用了」那一行挑得出来，没提到它的行不回
      const log = pluginLogSchema.parse(await callPlugins(client, 'readLog', { id: CARD }));
      expect(log.lines.map(({ text }) => text)).toContainEqual(
        expect.stringContaining(`${CARD} ${V3} 起不来，停用了`),
      );
      expect(log.lines.every(({ text }) => text.includes(CARD))).toBe(true);

      await callPlugins(client, 'reload', { id: CARD });
      await watch.until(() => (watch.plugin(CARD)?.isEnabled === true ? true : undefined));
      await report();
      await watch.until(() =>
        watch.plugin(CARD)?.disabledReason === 'problem' ? true : undefined,
      );

      await market.publish([], {
        [CARD]: [{ version: V3, reason: '起不来', at: '2026-12-11T01:00:00.000Z' }],
      });
      await callPlugins(client, 'check', {});
      const withdrawn = await watch.until(() => watch.plugin(CARD)?.withdrawn);
      expect(withdrawn.reason).toBe('起不来');
      expect(watch.list().notices.map(({ problem }) => problem.code)).toContain('withdrawn');

      await confirmed(context, callPlugins(client, 'rollback', { id: CARD }));
      expect(watch.plugin(CARD)).toMatchObject({ version: V2, isEnabled: true, state: 'running' });
      expect((await installedIn(home)).plugins[CARD]?.skipped).toBe(V3);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '验收 32：两个回声夹具全撤回、重启以后：回声服务从总清单撤下被移除（版本目录删掉、数据进废纸篓、提示已移除），回声卡留着、标已撤回',
    async () => {
      const market = await startPluginMarket();
      await market.publish([
        { id: SERVICE, file: echoPackages.service.v1 },
        { id: CARD, file: echoPackages.card.v1 },
      ]);
      const { home } = await scratchPluginHome();
      const first = await startPluginStoreHost(home, market);
      const before = await openClient(first);
      const context = { client: before.client, watch: await watchPlugins(before.client) };
      await callPlugins(context.client, 'check', {});
      await context.watch.until(() => context.watch.plugin(CARD)?.latest?.isInstallable);
      await confirmed(context, callPlugins(context.client, 'install', { ids: [CARD] }));
      const serviceState = join(home, 'state', SERVICE);
      await mkdir(serviceState, { recursive: true });
      await writeFile(join(serviceState, 'kept.json'), '{}');
      const withdrawal = { version: V1, reason: '不再提供', at: '2026-12-11T02:00:00.000Z' };
      await market.withdrawAll({ [SERVICE]: [withdrawal], [CARD]: [withdrawal] });
      // 这台 host 拉到撤回以后的总清单（存成上一份核过的），下次启动按它移除
      await callPlugins(context.client, 'check', {});
      await context.watch.until(() => context.watch.plugin(CARD)?.withdrawn);
      context.client.close();
      await first.stop();

      const second = await startPluginStoreHost(home, market);
      const { client } = await openClient(second);
      const watch = await watchPlugins(client);

      expect((await installedIn(home)).plugins[SERVICE]).toBeUndefined();
      const versionDirectory = join(dirname(installedFileOf(home)), 'store', SERVICE, V1);
      await expect(stat(versionDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
      // 挪走的是它的数据：原处没了，废纸篓里那一项里面是它存的文件
      await expect(stat(serviceState)).rejects.toMatchObject({ code: 'ENOENT' });
      const trashedState = await trashedPathOf(home, SERVICE);
      expect((await stat(join(trashedState ?? '', 'kept.json'))).isFile()).toBe(true);
      expect(watch.list().notices).toContainEqual(
        expect.objectContaining({
          pluginId: SERVICE,
          problem: expect.objectContaining({ code: 'removed' }),
        }),
      );
      expect(watch.plugin(SERVICE)?.version).toBeUndefined();
      expect(watch.plugin(CARD)).toMatchObject({
        version: V1,
        withdrawn: { reason: '不再提供' },
      });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A5（验收 16）：两个都回到 v1；先退回声服务时卡上写回声卡会用不了',
    async () => {
      const context = await v1InstalledWithV2Published();
      const { client, watch } = context;
      await confirmed(context, callPlugins(client, 'update', { ids: [CARD] }));
      const kept = await keptStateOf(context.home);

      const serviceCard = await confirmed(
        context,
        callPlugins(client, 'rollback', { id: SERVICE }),
      );

      expect(serviceCard.items[0]).toMatchObject({
        change: 'rollback',
        current: V2,
        plugin: { version: V1 },
      });
      expect(serviceCard.breaks.map(({ id }) => id)).toEqual([CARD]);
      expect(watch.plugin(SERVICE)).toMatchObject({ version: V1, skippedVersion: V2 });
      expect(watch.plugin(CARD)?.state).toBe('incompatible');
      await confirmed(context, callPlugins(client, 'rollback', { id: CARD }));
      expect(watch.plugin(CARD)).toMatchObject({ version: V1, state: 'running' });
      expect((await stat(kept)).isFile()).toBe(true);
      expect(await callOk(client, ECHO_METHOD, { text: '还在' })).toMatchObject({
        text: '还在',
        version: V1,
      });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A6（验收 35）、A11：卸载回声卡先出卡；不勾时配置和状态还在、两个版本目录和密钥进废纸篓；能重新装；勾了配置和状态也进；系统插件不能卸、不能停',
    async () => {
      const context = await marketHost([
        { id: SERVICE, file: echoPackages.service.v1 },
        { id: CARD, file: echoPackages.card.v1 },
      ]);
      const { client, watch, home } = context;
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
      await confirmed(context, callPlugins(client, 'install', { ids: [CARD] }));
      const stateDirectory = join(home, 'state', CARD);
      const secretFile = join(home, 'secrets', 'plugins', `${CARD}.json`);
      await mkdir(stateDirectory, { recursive: true });
      await writeFile(join(stateDirectory, 'count.json'), '{}');
      await mkdir(dirname(secretFile), { recursive: true });
      await writeFile(secretFile, '{}', { mode: 0o600 });

      const uninstallCard = await confirmed(
        context,
        callPlugins(client, 'uninstall', { id: CARD }),
      );

      expect(uninstallCard).toMatchObject({ canTrashData: true, items: [{ change: 'uninstall' }] });
      expect(await trashedNamesOf(home)).toEqual([V1, `${CARD}.json`].toSorted());
      expect((await stat(stateDirectory)).isDirectory()).toBe(true);
      expect(watch.plugin(CARD)).toMatchObject({
        uninstalled: { lastVersion: V1 },
        latest: { version: V1 },
      });
      expect(watch.plugin(CARD)).not.toHaveProperty('version');
      const uninstalledNotice = watch
        .list()
        .notices.find(({ problem }) => problem.code === 'uninstalled');
      // 一次操作的结局带上那次的 id，页签的步骤卡按它认（需求 0257）
      expect(uninstalledNotice?.operationId).toBe(uninstallCard.operationId);

      await confirmed(context, callPlugins(client, 'install', { ids: [CARD] }));
      expect(watch.plugin(CARD)).not.toHaveProperty('uninstalled');
      await confirmed(context, callPlugins(client, 'uninstall', { id: CARD }), {
        shouldTrashData: true,
      });
      expect(await trashedNamesOf(home)).toContain(CARD);

      const refused = await call(client, wireName(pluginsContract, 'uninstall'), { id: SERVICE });
      expect(refused.result).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
      const notStopped = await call(client, wireName(pluginsContract, 'setEnabled'), {
        id: SERVICE,
        enabled: false,
      });
      expect(notStopped.result).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A6（验收 35）：卸载过的个人插件留一条「以前装过」，「不再显示」就没了',
    async () => {
      const { home } = await scratchPluginHome();
      await placePluginPackage(home, echoPackages.personal, { origin: 'local' });
      const host = await startPluginStoreHost(home);
      const { client } = await openClient(host);
      const watch = await watchPlugins(client);
      const id = 'tester.greeter-new';
      await confirmed({ client, watch }, callPlugins(client, 'uninstall', { id }));
      expect(watch.plugin(id)).toMatchObject({
        kind: 'personal',
        latest: null,
        uninstalled: { lastVersion: V1 },
      });
      await callPlugins(client, 'dismissUninstalled', { id });
      await watch.until(() => (watch.plugin(id) === undefined ? true : undefined));
      client.close();
    },
    TEST_TIMEOUT_MS,
  );
});

describe('拒装、取消、没装全（真实 host 进程，假 GitHub）', () => {
  test(
    'A7：takes 写的插件不在：卡上有 problems、确认被拒、插件仓什么都没变',
    async () => {
      const context = await marketHost([
        { id: SERVICE, file: echoPackages.service.v2 },
        { id: CARD, file: echoPackages.card.badTakes },
      ]);
      const { client, watch, home } = context;
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
      const card = await cardFor(watch, callPlugins(client, 'install', { ids: [CARD] }));
      expect(card.problems).toEqual([
        {
          id: CARD,
          problem: {
            code: 'extension-rejected',
            params: {
              point: 'openatelier.test-echo/greeters',
              entry: 'loud',
              reason: 'bad-takes',
            },
          },
        },
      ]);
      const refused = await call(client, wireName(pluginsContract, 'confirm'), {
        cardId: card.id,
        unchecked: [],
      });
      expect(refused.result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
      expect(watch.plugin(CARD)).not.toHaveProperty('version');
      expect(watch.plugin(SERVICE)).not.toHaveProperty('version');
      expect(await readdir(dirname(installedFileOf(home)))).not.toContain('store');
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A8：要先更新软件的不出卡，回 INVALID_INPUT',
    async () => {
      const context = await marketHost([
        {
          id: SERVICE,
          file: echoPackages.service.v1,
          entry: (entry) => ({ ...entry, minApp: '9.0.0-beta' }),
        },
      ]);
      const { client, watch } = context;
      await watch.until(() => watch.plugin(SERVICE)?.latest?.blockedBy);
      const refused = await call(client, wireName(pluginsContract, 'install'), { ids: [SERVICE] });
      expect(refused.result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
      expect(watch.cards()).toEqual([]);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A10：等确认时取消：卡撤掉、操作结束、下的包删掉、插件仓什么都没变；同一个插件有操作时再点回 CONFLICT',
    async () => {
      const context = await marketHost([{ id: SERVICE, file: echoPackages.service.v1 }]);
      const { client, watch, home } = context;
      await watch.until(() => watch.plugin(SERVICE)?.latest?.isInstallable);
      const card = await cardFor(watch, callPlugins(client, 'install', { ids: [SERVICE] }));
      const staging = join(dirname(installedFileOf(home)), 'staging', 'downloads');
      expect(await readdir(staging)).toHaveLength(1);
      const again = await call(client, wireName(pluginsContract, 'install'), { ids: [SERVICE] });
      expect(again.result).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      await callPlugins(client, 'cancel', { operationId: card.operationId });
      await watch.until(() =>
        watch.cards().length === 0 && watch.plugin(SERVICE)?.operation === undefined
          ? true
          : undefined,
      );
      expect(await readdir(staging)).toEqual([]);
      expect(watch.plugin(SERVICE)).not.toHaveProperty('version');
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '验收 14：下到一半点取消，下的文件删掉；断网以后再点装，从断开的地方接着下（Range）',
    async () => {
      const market = await startPluginMarket();
      await market.publish([
        { id: SERVICE, file: echoPackages.service.v1 },
        { id: CARD, file: echoPackages.card.v1 },
      ]);
      const { home } = await scratchPluginHome();
      // 回声服务先放好：装回声卡只下它这一个包，卡住、断开的就是它
      await placePluginPackage(home, echoPackages.service.v1, { isProven: true });
      const host = await startPluginStoreHost(home, market);
      const { client } = await openClient(host);
      const watch = await watchPlugins(client);
      await callPlugins(client, 'check', {});
      const latest = await watch.until(() => watch.plugin(CARD)?.latest ?? undefined);
      expect(latest.size).toBeGreaterThan(CUT_BYTES);
      const staging = join(dirname(installedFileOf(home)), 'staging', 'downloads');
      const isIdle = () => (watch.plugin(CARD)?.operation === undefined ? true : undefined);

      market.github.stallNextDownload(CUT_BYTES);
      const operationId = await operationIdOf(callPlugins(client, 'install', { ids: [CARD] }));
      await watch.until(() => {
        const operation = watch.plugin(CARD)?.operation;
        const hasReceived = operation?.kind === 'downloading' && (operation.progress ?? 0) > 0;
        return hasReceived ? true : undefined;
      });
      await callPlugins(client, 'cancel', { operationId });
      await watch.until(isIdle);
      expect(await readdir(staging)).toEqual([]);

      market.github.interruptNextDownload(CUT_BYTES);
      await callPlugins(client, 'install', { ids: [CARD] });
      await watch.until(() =>
        watch
          .list()
          .notices.find(
            ({ pluginId, problem }) => pluginId === CARD && problem.code === 'operation-failed',
          ),
      );
      await watch.until(isIdle);
      const [part, ...others] = await readdir(staging);
      expect(others).toEqual([]);
      expect(part).toMatch(/\.part$/u);
      expect((await stat(join(staging, part ?? ''))).size).toBe(CUT_BYTES);

      await confirmed({ client, watch }, callPlugins(client, 'install', { ids: [CARD] }));
      expect(watch.plugin(CARD)?.version).toBe(V1);
      const ranges = market.github.downloads
        .filter(({ tag }) => tag.includes(CARD))
        .map(({ range }) => range);
      expect(ranges).toEqual([undefined, undefined, `bytes=${String(CUT_BYTES)}-`]);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '失败路径：包下不下来（release 没了）：不出卡、操作结束、出一条「没做完」带原因，什么都没装',
    async () => {
      const context = await marketHost([{ id: SERVICE, file: echoPackages.service.v1 }]);
      const { client, watch, market } = context;
      await watch.until(() => watch.plugin(SERVICE)?.latest?.isInstallable);
      market.dropPackage(SERVICE);
      await callPlugins(client, 'install', { ids: [SERVICE] });
      const failed = await watch.until(() =>
        watch.list().notices.find(({ problem }) => problem.code === 'operation-failed'),
      );
      expect(failed).toMatchObject({
        pluginId: SERVICE,
        problem: { params: { cause: expect.any(String) } },
      });
      await watch.until(() => (watch.plugin(SERVICE)?.operation === undefined ? true : undefined));
      expect(watch.cards()).toEqual([]);
      expect(watch.plugin(SERVICE)).not.toHaveProperty('version');
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A9：一起装时回声服务装上了、回声卡没装上（同版本号不同内容）：回声服务留着在跑，出「没装全」',
    async () => {
      const context = await marketHost([
        { id: SERVICE, file: echoPackages.service.v1 },
        { id: CARD, file: echoPackages.card.v1 },
      ]);
      const { client, watch, home } = context;
      // 插件仓里先摆一个同版本号、内容不同的回声卡目录
      const occupied = join(dirname(installedFileOf(home)), 'store', CARD, V1);
      await mkdir(occupied, { recursive: true });
      await writeFile(join(occupied, 'plugin.json'), JSON.stringify({ fingerprint: '别的' }));
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
      const installCard = await confirmed(context, callPlugins(client, 'install', { ids: [CARD] }));
      expect(watch.plugin(SERVICE)?.version).toBe(V1);
      expect(watch.plugin(CARD)).not.toHaveProperty('version');
      const partial = watch
        .list()
        .notices.find(({ problem }) => problem.code === 'partial-install');
      expect(partial?.operationId).toBe(installCard.operationId);
      expect(partial?.problem.params).toMatchObject({
        installed: SERVICE,
        failed: CARD,
        cause: 'version-conflict',
      });
      expect(await callOk(client, ECHO_METHOD, { text: '在吗' })).toMatchObject({ text: '在吗' });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );
});

// 回声卡现在是「已登记」；页面报这一代前端起好了以后，列表推来的那一份里它在用（需求 0298）
async function expectActiveOncePageStarted({ client, watch }: MarketHost): Promise<void> {
  await watch.until(() => (watch.plugin(CARD)?.activation === 'registered' ? true : undefined));
  await callPlugins(client, 'reportPageStart', {
    id: CARD,
    version: V1,
    generation: await generationOf(client, CARD),
    outcome: 'started',
  });
  await watch.until(() => (watch.plugin(CARD)?.activation === 'active' ? true : undefined));
}

test(
  '只有前端的插件：列表开着时页面报这一代起好了，列表推来的那一份里它从「已登记」变成在用；换一代以后要重新报（需求 0298）',
  async () => {
    const context = await marketHost([
      { id: SERVICE, file: echoPackages.service.v1 },
      { id: CARD, file: echoPackages.card.v1 },
    ]);
    const { client, watch } = context;
    await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
    await confirmed(context, callPlugins(client, 'install', { ids: [CARD] }));
    await expectActiveOncePageStarted(context);
    // 重新加载换一代：前端要重新报，报之前又是「已登记」
    await callPlugins(client, 'reload', { id: CARD });
    await expectActiveOncePageStarted(context);
    expect(watch.plugin(CARD)?.activation).toBe('active');
    client.close();
  },
  TEST_TIMEOUT_MS,
);

test(
  'A12：卡出来以后卡上的插件变了（起不来被停用）：确认回 CONFLICT「情况变了」、卡撤掉、什么都没换',
  async () => {
    const context = await v1InstalledWithV2Published();
    const { client, watch } = context;
    const card = await cardFor(watch, callPlugins(client, 'update', { ids: [CARD] }));
    await callPlugins(client, 'reportPageStart', {
      id: CARD,
      version: V1,
      generation: await generationOf(client, CARD),
      outcome: { failed: { code: 'apply-failed' } },
    });
    await watch.until(() => (watch.plugin(CARD)?.disabledReason === 'problem' ? true : undefined));

    const refused = await call(client, wireName(pluginsContract, 'confirm'), {
      cardId: card.id,
      unchecked: [],
    });

    expect(refused.result).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', message: '情况变了，重新点一次' },
    });
    await watch.until(() =>
      watch.cards().length === 0 && watch.plugin(CARD)?.operation === undefined ? true : undefined,
    );
    expect(watch.plugin(CARD)?.version).toBe(V1);
    client.close();
  },
  TEST_TIMEOUT_MS,
);

async function registeredIds(client: ProtocolClient): Promise<string[]> {
  const opened = await openSubscription(client, { topic: REGISTRY_TOPIC });
  return z
    .array(registryEntrySchema)
    .parse(opened.data)
    .map(({ id }) => id);
}

describe('卡挂着、排着队的时候情况变了（一审 M1、M3）', () => {
  test(
    '卡出来以后提供方被退回了：确认回 CONFLICT「情况变了」、卡撤掉，回声卡没换',
    async () => {
      const context = await v1InstalledWithV2Published();
      const { client, watch } = context;
      await confirmed(context, callPlugins(client, 'update', { ids: [SERVICE] }));
      const card = await cardFor(watch, callPlugins(client, 'update', { ids: [CARD] }));
      expect(card.items.map(({ plugin }) => plugin.id)).toEqual([CARD]);
      await confirmed(context, callPlugins(client, 'rollback', { id: SERVICE }));

      const refused = await call(client, wireName(pluginsContract, 'confirm'), {
        cardId: card.id,
        unchecked: [],
      });

      expect(refused.result).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      await watch.until(() => (watch.cards().length === 0 ? true : undefined));
      expect(watch.plugin(CARD)?.version).toBe(V1);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '勾掉被依赖的那个一起改过的：确认回 INVALID_INPUT、卡留着；不勾照常换上',
    async () => {
      // 回声卡 v2 要回声 1.1；条目里故意不写要回声服务（流水线会写），回声服务 v2 只作为「一起改过的」列在卡上
      const changes = [{ version: V2, title: 'feat: 两个一起改', commit: 'beef1234' }];
      const context = await marketHost([
        { id: SERVICE, file: echoPackages.service.v1 },
        { id: CARD, file: echoPackages.card.v1 },
      ]);
      const { client, watch, market } = context;
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
      await confirmed(context, callPlugins(client, 'install', { ids: [CARD] }));
      await market.publish([
        { id: SERVICE, file: echoPackages.service.v2, entry: (entry) => ({ ...entry, changes }) },
        {
          id: CARD,
          file: echoPackages.card.v2,
          entry: (entry) => ({ ...entry, changes, requires: { ...entry.requires, plugins: {} } }),
        },
      ]);
      await checkAgain(context, V2);
      const card = await cardFor(watch, callPlugins(client, 'update', { ids: [CARD] }));
      expect(card.items.map(({ plugin, reason }) => [plugin.id, reason])).toEqual([
        [CARD, 'asked'],
        [SERVICE, 'changedTogether'],
      ]);

      const refused = await call(client, wireName(pluginsContract, 'confirm'), {
        cardId: card.id,
        unchecked: [SERVICE],
      });

      expect(refused.result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
      expect(watch.cards().map(({ id }) => id)).toEqual([card.id]);
      await callPlugins(client, 'confirm', { cardId: card.id, unchecked: [] });
      await watch.until(() => settled(watch, CARD, V2));
      expect(watch.plugin(SERVICE)?.version).toBe(V2);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '你停用的插件更新、退回以后照旧停着：不登记、不跑，installed.json 还是你停的',
    async () => {
      const context = await v1InstalledWithV2Published();
      const { client, watch, home } = context;
      await callPlugins(client, 'setEnabled', { id: CARD, enabled: false });

      await confirmed(context, callPlugins(client, 'update', { ids: [CARD] }));
      // 操作结束和列表推新版本是两次推送，先后不定：等列表推到这一版再看（整套跑时挂过一次，退回后列表还是 v2）
      await watch.until(() => settled(watch, CARD, V2));

      expect(watch.plugin(CARD)).toMatchObject({
        version: V2,
        isEnabled: false,
        state: 'disabled',
      });
      expect(await registeredIds(client)).not.toContain(CARD);
      await confirmed(context, callPlugins(client, 'rollback', { id: CARD }));
      await watch.until(() => settled(watch, CARD, V1));
      expect(watch.plugin(CARD)).toMatchObject({ version: V1, isEnabled: false });
      expect(await registeredIds(client)).not.toContain(CARD);
      expect((await installedIn(home)).plugins[CARD]).toMatchObject({ isEnabled: false });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '停着的时候它要的服务被退回了：启用按现在会跑的样子整包核，核不过回 INVALID_INPUT、照旧停着',
    async () => {
      const context = await v1InstalledWithV2Published();
      const { client, watch, home } = context;
      await confirmed(context, callPlugins(client, 'update', { ids: [CARD] }));
      await callPlugins(client, 'setEnabled', { id: CARD, enabled: false });
      await confirmed(context, callPlugins(client, 'rollback', { id: SERVICE }));

      const refused = await call(client, wireName(pluginsContract, 'setEnabled'), {
        id: CARD,
        enabled: true,
      });

      expect(refused.result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
      expect(watch.plugin(CARD)).toMatchObject({ version: V2, isEnabled: false });
      expect(await registeredIds(client)).not.toContain(CARD);
      expect((await installedIn(home)).plugins[CARD]).toMatchObject({ isEnabled: false });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );
});

describe('软件换包前关插件队列（需求 0258，经 host.sock）', () => {
  test(
    '失败路径：有插件正在换时关队列回 busy、不等；换完了再关就关得上',
    async () => {
      const context = await marketHost([
        { id: SERVICE, file: echoPackages.service.v1 },
        { id: CARD, file: echoPackages.card.v1 },
      ]);
      const { client, watch, market, home } = context;
      const release = join(home, SLOW_START_RELEASE_FILE);
      // 用例在放行之前就失败了，也别让 host 里那个插件一直卡在 import：收尾时放行一次（审核员 34fbded5 提）
      onTestFinished(() => writeFile(release, ''));
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
      await confirmed(context, callPlugins(client, 'install', { ids: [CARD] }));
      await market.publish([{ id: SERVICE, file: echoPackages.service.slowV2 }]);
      await callPlugins(client, 'check', {});
      await watch.until(() => (watch.plugin(SERVICE)?.latest?.version === V2 ? true : undefined));
      const card = await cardFor(watch, callPlugins(client, 'update', { ids: [SERVICE] }));
      await callPlugins(client, 'confirm', { cardId: card.id, unchecked: [] });
      await watch.until(() =>
        watch.plugin(SERVICE)?.operation?.kind === 'swapping' ? true : undefined,
      );

      expect(await holdPlugins(home)).toBe('busy');
      await writeFile(release, '');
      await watch.until(() => settled(watch, SERVICE, V2));
      expect(await holdPlugins(home)).toBe('held');
      await releasePlugins(home);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '失败路径：关着时确认的更新等着、列表出「软件正在更新」；主进程决定不装发 release，等着的换上接着走、提示撤掉',
    async () => {
      const context = await v1InstalledWithV2Published();
      const { client, watch, home } = context;
      const hasAppUpdatingNotice = () =>
        watch.list().notices.some(({ problem }) => problem.code === APP_UPDATING_NOTICE);

      expect(await holdPlugins(home)).toBe('held');
      await watch.until(() => (hasAppUpdatingNotice() ? true : undefined));
      const card = await cardFor(watch, callPlugins(client, 'update', { ids: [CARD] }));
      await callPlugins(client, 'confirm', { cardId: card.id, unchecked: [] });
      await watch.until(() =>
        watch.plugin(CARD)?.operation?.kind === 'queued' ? true : undefined,
      );
      expect(watch.plugin(CARD)?.version).toBe(V1);

      await releasePlugins(home);
      await watch.until(() => settled(watch, CARD, V2));
      await watch.until(() => (hasAppUpdatingNotice() ? undefined : true));
      client.close();
    },
    TEST_TIMEOUT_MS,
  );
});

// 有人动过插件仓里装好的一版：版本目录装好就是只读的，先把这个文件改回能写，再改它的内容
async function tamper(
  home: string,
  tampered: { readonly id: string; readonly version: string; readonly file: string },
): Promise<void> {
  const path = join(home, 'plugins', 'store', tampered.id, tampered.version, tampered.file);
  await chmod(path, 0o644);
  await writeFile(path, '// 被改过\n');
}

// 停掉这台 host、改坏一个文件、在同一个数据目录上重起，连上、检查一次
async function restartedAfterTamper(
  context: MarketHost,
  tampered: { readonly id: string; readonly version: string; readonly file: string },
) {
  context.client.close();
  await context.host.stop();
  await tamper(context.home, tampered);
  const host = await startPluginStoreHost(context.home, context.market);
  const { client, welcome } = await openClient(host);
  const watch = await watchPlugins(client);
  await callPlugins(client, 'check', {});
  return { ...context, host, client, watch, welcome };
}

describe('加载前核出文件被改过（需求 0260，验收 21，真实 host 进程，假 GitHub）', () => {
  test(
    'A1、A2、A7：回声卡的 page.js 被改过，重起 host：不登记、列表 damaged 带原因、出 damaged 提示、installed.json 不变；重新装一次：卡上写 reinstall，确认后坏的那份进废纸篓、登记回来、提示没了',
    async () => {
      const installed = await marketHost([
        { id: SERVICE, file: echoPackages.service.v1 },
        { id: CARD, file: echoPackages.card.v1 },
      ]);
      await installed.watch.until(() => installed.watch.plugin(CARD)?.latest?.isInstallable);
      await confirmed(installed, callPlugins(installed.client, 'install', { ids: [CARD] }));
      const recorded = await installedIn(installed.home);

      const context = await restartedAfterTamper(installed, {
        id: CARD,
        version: V1,
        file: 'page.js',
      });
      const { client, watch } = context;

      expect(context.welcome.plugins?.map(({ id }) => id)).toEqual([SERVICE]);
      await watch.until(() => (watch.plugin(CARD)?.state === 'damaged' ? true : undefined));
      expect(watch.plugin(CARD)?.problem).toMatchObject({
        code: 'files-tampered',
        params: { reason: 'file-hash', file: 'page.js' },
      });
      expect(
        watch
          .list()
          .notices.map(({ pluginId, problem }) => [pluginId, problem.code, problem.params]),
      ).toEqual([
        [
          CARD,
          'damaged',
          expect.objectContaining({ version: V1, cause: 'files-tampered', file: 'page.js' }),
        ],
      ]);
      // 回声卡那一项不变（回声服务重起后重新试用，trial 的时间会变）
      expect((await installedIn(context.home)).plugins[CARD]).toEqual(recorded.plugins[CARD]);

      const card = await confirmed(context, callPlugins(client, 'reinstall', { id: CARD }));

      expect(card.items.map(({ plugin, change }) => [plugin.id, change])).toEqual([
        [CARD, 'reinstall'],
      ]);
      await watch.until(() => (watch.plugin(CARD)?.state === 'running' ? true : undefined));
      expect(watch.plugin(CARD)?.problem).toBeUndefined();
      expect(watch.list().notices).toEqual([]);
      expect(await generationOf(client, CARD)).toBeGreaterThan(0);
      expect(await trashedNamesOf(context.home)).toEqual([
        expect.stringContaining(`${CARD}-${V1}`),
      ]);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A5：开着的时候回声卡的 page.js 被改了，停用再启用：启用时核不过，跟启动时一样记 damaged、出提示，不登记',
    async () => {
      const context = await marketHost([
        { id: SERVICE, file: echoPackages.service.v1 },
        { id: CARD, file: echoPackages.card.v1 },
      ]);
      const { client, watch, home } = context;
      await watch.until(() => watch.plugin(CARD)?.latest?.isInstallable);
      await confirmed(context, callPlugins(client, 'install', { ids: [CARD] }));
      await tamper(home, { id: CARD, version: V1, file: 'page.js' });

      await callPlugins(client, 'setEnabled', { id: CARD, enabled: false });
      await callPlugins(client, 'setEnabled', { id: CARD, enabled: true });

      await watch.until(() => (watch.plugin(CARD)?.state === 'damaged' ? true : undefined));
      expect(watch.plugin(CARD)?.problem).toMatchObject({ code: 'files-tampered' });
      expect(watch.list().notices.map(({ pluginId, problem }) => [pluginId, problem.code])).toEqual(
        [[CARD, 'damaged']],
      );
      const opened = await openSubscription(client, { topic: REGISTRY_TOPIC });
      const registered = z
        .array(registryEntrySchema)
        .parse(opened.data)
        .map(({ id }) => id);
      expect(registered).toEqual([SERVICE]);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'A4：回声服务 v2 的 host.js 被改过、留着 v1，重起 host：换回 v1 照常回声，记 fallback 不记跳过，坏的 v2 进废纸篓；总清单的 v2 照常能更新回去',
    async () => {
      const installed = await v1InstalledWithV2Published();
      await confirmed(installed, callPlugins(installed.client, 'update', { ids: [SERVICE] }));

      const context = await restartedAfterTamper(installed, {
        id: SERVICE,
        version: V2,
        file: 'host.js',
      });
      const { client, watch } = context;

      expect(context.welcome.plugins?.find(({ id }) => id === SERVICE)).toMatchObject({
        version: V1,
      });
      expect(await callOk(client, ECHO_METHOD, { text: '还在' })).toMatchObject({ text: '还在' });
      const service = (await installedIn(context.home)).plugins[SERVICE];
      expect(service).toMatchObject({
        current: { version: V1 },
        fallback: { bad: V2, now: 'previous', problem: { code: 'files-tampered' } },
      });
      expect(service?.skipped).toBeUndefined();
      expect(await trashedNamesOf(context.home)).toEqual([V2]);
      await watch.until(() => (watch.plugin(SERVICE)?.hasUpdate === true ? true : undefined));
      expect(
        watch.list().notices.map(({ problem }) => [problem.code, problem.params?.['cause']]),
      ).toEqual([['fallback', 'files-tampered']]);
      client.close();
    },
    TEST_TIMEOUT_MS,
  );
});

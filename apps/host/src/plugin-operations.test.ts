// 装上、更新、退回、撤回、卸载（需求 0254，〔服务〕层，设计第 10.4、10.6、14.3 节）：插件现打成包，起真实的 host 进程，经协议调
// 内核服务 `openatelier.shell/plugins`。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { placePluginPackage } from '@openatelier/host-core/place-package';
import { PLUGIN_SOURCES, type PluginOverlay } from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  installedIn,
  packPlugin,
  scratchPluginHome,
  startPluginMarket,
  startPluginStoreHost,
} from './testing/plugin-store-hosts.ts';
import { callPlugins, watchPlugins, type PluginWatch } from './testing/plugin-watch.ts';
import { callOk, openClient } from './testing/protocol-session.ts';

// 包要构建、跑一遍记录子进程，再起真实进程
const TEST_TIMEOUT_MS = 180_000;
const ECHO_METHOD = 'openatelier.demo-service/echo.echo';
const VERSION = '0.1.0-beta';
const SERVICE = 'openatelier.demo-service';
const CARD = 'openatelier.demo-card';
const V1 = '0.1.0-beta';
const operationSchema = z.object({ operationId: z.string() });
const TRY_INSTALL = '试装';
const PROBE_ANCHOR = '        const id = greeter ?? PLAIN_GREETER;';

/**
 * 演示服务的一个测试版：后台部分在 `requires` 里写上内核的插件服务，`echo` 收到「试装」时经自己的门面调 `install`，把结果
 * （成了，或者错误码）当回声还回来。
 */
const INSTALL_PROBE: PluginOverlay = {
  'plugin.json': (original) => {
    const manifest: { requires: { services: Record<string, string> } } = JSON.parse(original);
    manifest.requires.services['openatelier.shell/plugins'] = '1.0';
    return `${JSON.stringify(manifest, null, 2)}\n`;
  },
  'src/host/index.ts': (original) => {
    if (!original.includes(PROBE_ANCHOR)) {
      throw new Error(`演示服务改了，覆盖的锚点找不到：${PROBE_ANCHOR}`);
    }
    return original.replace(
      PROBE_ANCHOR,
      () => `        if (text === '${TRY_INSTALL}') {
          const outcome = await ctx.services
            .use('openatelier.shell/plugins')
            .call('install', { ids: [] })
            .then(
              () => '调到了',
              (error: unknown) => String((error as { code?: unknown }).code),
            );
          return { text: outcome, by: 'probe', version: ctx.self.version, startedAt };
        }
${PROBE_ANCHOR}`,
    );
  },
};

test(
  '出入第 8 条：系统插件的后台部分写了 requires 也调不到要亲手点的 install，回 PERMISSION_DENIED',
  async () => {
    const { home, packages } = await scratchPluginHome();
    const probe = await packPlugin(packages, {
      source: PLUGIN_SOURCES.demoService,
      version: VERSION,
      overlay: INSTALL_PROBE,
      isSigned: true,
    });
    await placePluginPackage(home, probe, { isProven: true });
    const host = await startPluginStoreHost(home);
    const { client } = await openClient(host);

    expect(await callOk(client, ECHO_METHOD, { text: TRY_INSTALL })).toMatchObject({
      text: 'PERMISSION_DENIED',
      by: 'probe',
    });
    client.close();
  },
  TEST_TIMEOUT_MS,
);

interface DemoPackages {
  readonly service: { readonly v1: string };
  readonly card: { readonly v1: string };
}

let demos: DemoPackages;
let packagesDirectory: string;

beforeAll(async () => {
  packagesDirectory = await mkdtemp(join(tmpdir(), 'oa-operations-packages-'));
  const pack = (name: string, source: string, version: string) =>
    packPlugin(join(packagesDirectory, name), { source, version, isSigned: true });
  demos = {
    service: { v1: await pack('service', PLUGIN_SOURCES.demoService, V1) },
    card: { v1: await pack('card', PLUGIN_SOURCES.demoCard, V1) },
  };
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await rm(packagesDirectory, { recursive: true, force: true });
});

// 换上了这一版、操作也结束了
function settled(watch: PluginWatch, id: string, version: string): true | undefined {
  const plugin = watch.plugin(id);
  return plugin?.version === version && plugin.operation === undefined ? true : undefined;
}

// 点「装」「更新」……：马上回操作 id，再等这个操作出的卡
async function cardFor(watch: PluginWatch, operation: Promise<unknown>) {
  const { operationId } = operationSchema.parse(await operation);
  return watch.until(() => watch.cards().find((card) => card.operationId === operationId));
}

describe('从市场装（真实 host 进程，假 GitHub）', () => {
  test(
    'A1（验收 4）：装演示卡 v1，卡上写要一起装演示服务；确认后不重启：演示服务在跑，演示卡已登记、代码没跑',
    async () => {
      const market = await startPluginMarket();
      await market.publish([
        { id: SERVICE, file: demos.service.v1 },
        { id: CARD, file: demos.card.v1 },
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
      // 演示卡 v1 带 shared.js：也会在这台电脑上跑代码（设计第 5.6 节）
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

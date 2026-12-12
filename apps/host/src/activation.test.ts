// 注册和触发跨重启（需求 0250，〔服务〕层，设计第 10.6 节）：demo 现打成签好名的包、直接放进插件仓（不走「装」），起真实的
// host 进程（入口 testing/example-host.ts），看 installed.json 和 host 的退出码。验收 5：放进去不触发、重启还是「已登记」；
// 验收 17：「import 时就让 host 退出」那一版崩在试用中，下次启动换回上一版（真的 v1，回声调得通，0252 A12），插件列表里
// 提示上次没起好（0259 G9）；正常退出先删 trial
import { placePluginPackage } from '@openatelier/host-core/place-package';
import { CRASH_ON_IMPORT, HostStartError, PLUGIN_SOURCES } from '@openatelier/testkit/node';
import { describe, expect, test } from 'vitest';
import {
  installedIn,
  packPlugin,
  scratchPluginHome,
  startPluginStoreHost,
} from './testing/plugin-store-hosts.ts';
import { watchPlugins } from './testing/plugin-watch.ts';
import { activatePlugins, call, openClient } from './testing/protocol-session.ts';

// 每个包都要构建、跑一遍记录子进程，再起两三次真实进程
const TEST_TIMEOUT_MS = 180_000;
const EXIT_FAILURE = 1;
const SERVICE = 'openatelier.demo-service';
const CARD = 'openatelier.demo-card';
const ECHO_METHOD = 'openatelier.demo-service/echo.echo';
const PREVIOUS = '0.1.0-beta';
const CURRENT = '0.1.1-beta';

describe('跨重启（需求 0250）', () => {
  test(
    '验收 5：演示卡 v1 放进插件仓、不触发，正常退出再起、被强杀再起，都还是已登记',
    async () => {
      const { home, packages } = await scratchPluginHome();
      await placePluginPackage(
        home,
        await packPlugin(packages, {
          source: PLUGIN_SOURCES.demoCard,
          version: PREVIOUS,
          isSigned: true,
        }),
      );
      for (const stopping of ['SIGTERM', 'SIGKILL'] as const) {
        const host = await startPluginStoreHost(home);
        const { welcome, client } = await openClient(host);
        expect(welcome.plugins?.map(({ id }) => id)).toContain(CARD);
        client.close();
        host.child.kill(stopping);
        await host.exited;
      }
      // 被强杀以后再起一次：启动时的第 8 条不把它判成起不来
      const restarted = await startPluginStoreHost(home);
      const reopened = await openClient(restarted);
      expect(reopened.welcome.plugins.map(({ id }) => id)).toContain(CARD);
      reopened.client.close();
      const card = (await installedIn(home)).plugins[CARD];
      expect(card).toMatchObject({
        isEnabled: true,
        current: { version: PREVIOUS, isProven: false },
      });
      expect(card?.trial).toBeUndefined();
      expect(card?.problem).toBeUndefined();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '验收 17：import 时就退出的那一版崩在试用中（先记 trial、退出码 1），下次启动换回上一版、起得来，列表里提示上次没起好',
    async () => {
      const { home, packages } = await scratchPluginHome();
      const source = PLUGIN_SOURCES.demoService;
      await placePluginPackage(
        home,
        await packPlugin(packages, { source, version: PREVIOUS, isSigned: true }),
        {
          isProven: true,
        },
      );
      await placePluginPackage(
        home,
        await packPlugin(packages, {
          source,
          version: CURRENT,
          overlay: CRASH_ON_IMPORT,
          isSigned: true,
        }),
      );

      const crashed = await startPluginStoreHost(home).catch((error: unknown) => error);

      expect(crashed).toBeInstanceOf(HostStartError);
      expect(crashed instanceof HostStartError ? crashed.exit.code : undefined).toBe(EXIT_FAILURE);
      expect((await installedIn(home)).plugins[SERVICE]?.trial).toMatchObject({ version: CURRENT });

      const host = await startPluginStoreHost(home);
      const { welcome, client } = await openClient(host);
      expect(welcome.plugins?.find(({ id }) => id === SERVICE)).toMatchObject({
        version: PREVIOUS,
      });
      // 换回来的是真的 v1：回声服务调得通（0252 A12）
      const echoed = await call(client, ECHO_METHOD, { text: '还在' });
      expect(echoed.result).toMatchObject({
        ok: true,
        output: { text: '还在', version: PREVIOUS },
      });
      // 「上次没起好」：插件列表里有一条演示服务的换回提示，原因是试用中崩了
      const watch = await watchPlugins(client);
      expect(watch.list().notices).toContainEqual(
        expect.objectContaining({
          pluginId: SERVICE,
          problem: expect.objectContaining({
            code: 'fallback',
            params: expect.objectContaining({ cause: 'crashed-during-trial' }),
          }),
        }),
      );
      client.close();
      expect((await installedIn(home)).plugins[SERVICE]).toMatchObject({
        current: { version: PREVIOUS },
        skipped: CURRENT,
        fallback: { bad: CURRENT, now: 'previous', problem: { code: 'crashed-during-trial' } },
      });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '正常退出先删 trial：没转正的系统插件一起来就在试用中，SIGTERM 以后 installed.json 里没有 trial',
    async () => {
      const { home, packages } = await scratchPluginHome();
      await placePluginPackage(
        home,
        await packPlugin(packages, {
          source: PLUGIN_SOURCES.demoService,
          version: PREVIOUS,
          isSigned: true,
        }),
      );
      const host = await startPluginStoreHost(home);
      const { client } = await openClient(host);
      await activatePlugins(client, [SERVICE]);
      client.close();
      expect((await installedIn(home)).plugins[SERVICE]?.trial).toMatchObject({
        version: PREVIOUS,
      });

      const exit = await host.stop();

      expect(exit.code).toBe(0);
      const service = (await installedIn(home)).plugins[SERVICE];
      expect(service?.trial).toBeUndefined();
      expect(service).toMatchObject({ isEnabled: true, current: { isProven: false } });
    },
    TEST_TIMEOUT_MS,
  );
});

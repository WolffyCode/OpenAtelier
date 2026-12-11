// 装上、更新、退回、撤回、卸载（需求 0254，〔服务〕层，设计第 10.4、10.6、14.3 节）：插件现打成包，起真实的 host 进程，经协议调
// 内核服务 `openatelier.shell/plugins`。
import { placePluginPackage } from '@openatelier/host-core/place-package';
import { PLUGIN_SOURCES, type PluginOverlay } from '@openatelier/testkit/node';
import { expect, test } from 'vitest';
import {
  packPlugin,
  scratchPluginHome,
  startPluginStoreHost,
} from './testing/plugin-store-hosts.ts';
import { callOk, openClient } from './testing/protocol-session.ts';

// 包要构建、跑一遍记录子进程，再起真实进程
const TEST_TIMEOUT_MS = 180_000;
const ECHO_METHOD = 'openatelier.demo-service/echo.echo';
const VERSION = '0.1.0-beta';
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

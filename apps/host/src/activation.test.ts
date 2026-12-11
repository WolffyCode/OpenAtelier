// 注册和触发跨重启（需求 0250，〔服务〕层，设计第 10.6 节）：demo 现打成签好名的包、直接放进插件仓（不走「装」），起真实的
// host 进程（入口 testing/example-host.ts），看 installed.json 和 host 的退出码。验收 5：放进去不触发、重启还是「已登记」；
// 验收 17：「import 时就让 host 退出」那一版崩在试用中，下次启动换回上一版；正常退出先删 trial
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installedFileOf } from '@openatelier/host-core/install-fixture';
import { placePluginPackage } from '@openatelier/host-core/place-package';
import { rawPublicKeyOf } from '@openatelier/host-core/release-signing';
import {
  CRASH_ON_IMPORT,
  HostStartError,
  packPluginFixture,
  PLUGIN_SOURCES,
  removePluginHome,
  startHostProcess,
  type HostProcess,
  type PluginOverlay,
} from '@openatelier/testkit/node';
import { afterEach, describe, expect, test } from 'vitest';
import { activatePlugins, openClient } from './testing/protocol-session.ts';

const ENTRY = new URL('testing/example-host.ts', import.meta.url);
// 每个包都要构建、跑一遍记录子进程，再起两三次真实进程
const TEST_TIMEOUT_MS = 180_000;
const EXIT_FAILURE = 1;
const SERVICE = 'openatelier.demo-service';
const CARD = 'openatelier.demo-card';
const PREVIOUS = '0.1.0-beta';
const CURRENT = '0.1.1-beta';

const signingKey = generateKeyPairSync('ed25519').privateKey;
const SIGNING_KEY_PEM = signingKey.export({ type: 'pkcs8', format: 'pem' }).toString();
// 系统插件要我们的签名才加载：host 认的公钥跟软件更新同一把，经主进程交来的更新上下文给（alpha 通道照样不查更新）
const UPDATE_CONTEXT = JSON.stringify({
  indexPublicKey: rawPublicKeyOf(signingKey),
  certificateSha1: '0'.repeat(40),
  baseUrl: 'http://127.0.0.1:9',
  appBundle: '/Applications/OpenAtelier 测试.app',
  appName: 'OpenAtelier',
  bundleId: 'com.openatelier.test',
});

// K6 之前演示服务 v1 一 apply 就要 ctx.extensions，起不来；在 host 里先返回、什么都不做，打包时（记录子进程没有这个变量）
// 照原样登记。K6 合进来以后去掉，改回真 v1（实现方案 K6 验收）
const APPLY_LINE = 'export function apply(ctx: HostPluginContext): void {';
const QUIET_IN_HOST: PluginOverlay = {
  'src/host/index.ts': (original) => {
    if (original.split(APPLY_LINE).length !== 2) {
      throw new Error('演示服务的后台入口里 apply 那一行不是正好一处');
    }
    return original.replace(
      APPLY_LINE,
      `${APPLY_LINE}\n  if (process.env['OPENATELIER_HOME'] !== undefined) {\n    return;\n  }`,
    );
  },
};

const homes: string[] = [];
const hosts: HostProcess[] = [];
afterEach(async () => {
  for (const host of hosts.splice(0)) {
    await host.stop();
  }
  for (const home of homes.splice(0)) {
    await removePluginHome(home);
  }
});

async function scratchHome(): Promise<{ home: string; packages: string }> {
  const root = await mkdtemp(join(tmpdir(), 'oa-activation-'));
  homes.push(root);
  // 插件仓不替人建数据目录
  const home = join(root, '数据 目录');
  await mkdir(home);
  return { home, packages: join(root, 'packages') };
}

// 同一份 demo 源码按这个版本号（可选盖上覆盖）现打一个签好名的包，放在 `packages/<版本号>/` 下
async function pack(
  packages: string,
  build: { readonly source: string; readonly version: string; readonly overlay?: PluginOverlay },
): Promise<string> {
  const packed = await packPluginFixture({
    ...build,
    outDirectory: join(packages, build.version),
    signingKeyPem: SIGNING_KEY_PEM,
  });
  return packed.file;
}

async function startHost(home: string): Promise<HostProcess> {
  const host = await startHostProcess({
    entry: ENTRY,
    home,
    env: { OPENATELIER_UPDATE_CONTEXT: UPDATE_CONTEXT },
  });
  hosts.push(host);
  return host;
}

interface InstalledRecord {
  readonly plugins: Readonly<
    Record<
      string,
      {
        readonly current: { readonly version: string; readonly isProven: boolean };
        readonly isEnabled: boolean;
        readonly trial?: unknown;
        readonly skipped?: string;
        readonly fallback?: unknown;
        readonly problem?: unknown;
      }
    >
  >;
}

async function installedIn(home: string): Promise<InstalledRecord> {
  const parsed: InstalledRecord = JSON.parse(await readFile(installedFileOf(home), 'utf8'));
  return parsed;
}

describe('跨重启（需求 0250）', () => {
  test(
    '验收 5：演示卡 v1 放进插件仓、不触发，正常退出再起、被强杀再起，都还是已登记',
    async () => {
      const { home, packages } = await scratchHome();
      await placePluginPackage(
        home,
        await pack(packages, { source: PLUGIN_SOURCES.demoCard, version: PREVIOUS }),
      );
      for (const stopping of ['SIGTERM', 'SIGKILL'] as const) {
        const host = await startHost(home);
        const { welcome, client } = await openClient(host);
        expect(welcome.plugins?.map(({ id }) => id)).toContain(CARD);
        client.close();
        host.child.kill(stopping);
        await host.exited;
      }
      // 被强杀以后再起一次：启动时的第 8 条不把它判成起不来
      const restarted = await startHost(home);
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
    '验收 17：import 时就退出的那一版崩在试用中（先记 trial、退出码 1），下次启动换回上一版、起得来',
    async () => {
      const { home, packages } = await scratchHome();
      const source = PLUGIN_SOURCES.demoService;
      await placePluginPackage(
        home,
        await pack(packages, { source, version: PREVIOUS, overlay: QUIET_IN_HOST }),
        {
          isProven: true,
        },
      );
      await placePluginPackage(
        home,
        await pack(packages, { source, version: CURRENT, overlay: CRASH_ON_IMPORT }),
      );

      const crashed = await startHost(home).catch((error: unknown) => error);

      expect(crashed).toBeInstanceOf(HostStartError);
      expect(crashed instanceof HostStartError ? crashed.exit.code : undefined).toBe(EXIT_FAILURE);
      expect((await installedIn(home)).plugins[SERVICE]?.trial).toMatchObject({ version: CURRENT });

      const host = await startHost(home);
      const { welcome, client } = await openClient(host);
      client.close();
      expect(welcome.plugins?.find(({ id }) => id === SERVICE)).toMatchObject({
        version: PREVIOUS,
      });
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
      const { home, packages } = await scratchHome();
      await placePluginPackage(
        home,
        await pack(packages, {
          source: PLUGIN_SOURCES.demoService,
          version: PREVIOUS,
          overlay: QUIET_IN_HOST,
        }),
      );
      const host = await startHost(home);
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

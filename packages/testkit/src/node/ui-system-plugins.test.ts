import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import { removePluginHome, startHostWithPlugins } from './plugin-fixtures.ts';
import { startPluginMarket } from './plugin-market.ts';
import { connectProtocolClient } from './protocol-client.ts';
import { packUiSystemPlugins, writeTestSeeds } from './ui-system-plugins.ts';

// 仓库的 plugins/ 下现在还没有带 uiRole 的系统插件：拿 0265 的假界面系统插件那一目录的夹具验这条路
const FIXTURE_PLUGINS = fileURLToPath(
  new URL('../../../../tests/fixtures/plugins/', import.meta.url),
);
const FAKE_CANVAS = 'openatelier.test-canvas';
const WINDOW_ID = 'test-window';
// 打一个包、起两台 host
const TEST_TIMEOUT_MS = 60_000;
// 打一个包、起四台 host、开两个假市场
const MARKET_TEST_TIMEOUT_MS = 120_000;
// host 起来以后拉一次总清单、存进数据目录
const INDEX_CACHED_TIMEOUT_MS = 20_000;

type Packed = Awaited<ReturnType<typeof packUiSystemPlugins>>;

function seedsOption(seedsDirectory: string | undefined) {
  return seedsDirectory === undefined ? {} : { seedsDirectory };
}

/** 照这些选项起一台 host，像本机 host 的窗口那样握手，回它下发的版本组。 */
async function helloGroupOf(options: Parameters<typeof startHostWithPlugins>[0]) {
  const host = await startHostWithPlugins(options);
  try {
    const client = await connectProtocolClient(host.url);
    try {
      const reply = await client.hello(host.credential, undefined, WINDOW_ID);
      if (reply.t !== 'welcome') {
        throw new Error(`握手被拒：${reply.reason}`);
      }
      return reply.uiGroup;
    } finally {
      client.close();
    }
  } finally {
    await host.stop();
  }
}

/**
 * 接一个总清单里什么都不列的假市场，在同一个数据目录起两次 host：第一次放进这些包、拉到总清单存下，第二次起的时候照存下的总清单
 * 整理插件仓（没列的系统插件要移除，安装包带着的不移除）。回第二次握手时版本组里的插件 id。
 */
async function pluginsAfterRestartOnEmptyMarket(packages: Packed, seedsDirectory?: string) {
  const market = await startPluginMarket();
  const home = await mkdtemp(join(tmpdir(), 'openatelier-ui-seeds-market-'));
  try {
    await market.publish([]);
    const common = { plugins: [], market, home, ...seedsOption(seedsDirectory) };
    const first = await startHostWithPlugins({ ...common, packages });
    try {
      const indexCache = join(home, 'updates', 'index-cache.json');
      await vi.waitFor(() => expect(existsSync(indexCache)).toBe(true), {
        timeout: INDEX_CACHED_TIMEOUT_MS,
      });
    } finally {
      await first.stop();
    }
    const group = await helloGroupOf(common);
    return group?.plugins.map(({ id }) => id);
  } finally {
    await market.close();
    await removePluginHome(home);
  }
}

/** 版本组里每个插件的 id 和角色。 */
async function uiGroupPluginsOf(packages: Packed) {
  const group = await helloGroupOf({ plugins: [], packages });
  return group?.plugins.map(({ id, role }) => ({ id, role }));
}

test(
  '整次运行打一次：带 uiRole 的系统插件打成签了名的包，放进两台 host，两台都在版本组里下发它',
  { timeout: TEST_TIMEOUT_MS },
  async () => {
    const outDirectory = await mkdtemp(join(tmpdir(), 'openatelier-ui-plugins-test-'));
    try {
      const packed = await packUiSystemPlugins(outDirectory, FIXTURE_PLUGINS);
      expect(packed.map(({ id, isSigned }) => ({ id, isSigned }))).toEqual([
        { id: FAKE_CANVAS, isSigned: true },
      ]);
      const expected = [{ id: FAKE_CANVAS, role: 'canvas' }];
      expect(await uiGroupPluginsOf(packed)).toEqual(expected);
      expect(await uiGroupPluginsOf(packed)).toEqual(expected);
    } finally {
      await rm(outDirectory, { recursive: true, force: true });
    }
  },
);

test(
  '种子目录（需求 0283）：带上这几个包的种子，host 当它们是安装包带的，版本组要它们担的角色；不带种子就不要',
  { timeout: TEST_TIMEOUT_MS },
  async () => {
    const outDirectory = await mkdtemp(join(tmpdir(), 'openatelier-ui-seeds-test-'));
    try {
      const packed = await packUiSystemPlugins(outDirectory, FIXTURE_PLUGINS);
      const seedsDirectory = await writeTestSeeds(packed, outDirectory);
      const withSeeds = { plugins: [], packages: packed, seedsDirectory };
      expect((await helloGroupOf(withSeeds))?.requiredRoles).toEqual(['canvas']);
      expect((await helloGroupOf({ plugins: [], packages: packed }))?.requiredRoles).toEqual([]);
    } finally {
      await rm(outDirectory, { recursive: true, force: true });
    }
  },
);

test(
  '种子护着（0283 审核 S3）：假市场的总清单不列假画布，带种子的 host 重起以后它还在；不带种子的当成撤下的移除了',
  { timeout: MARKET_TEST_TIMEOUT_MS },
  async () => {
    const outDirectory = await mkdtemp(join(tmpdir(), 'openatelier-ui-seeds-market-test-'));
    try {
      const packed = await packUiSystemPlugins(outDirectory, FIXTURE_PLUGINS);
      const seedsDirectory = await writeTestSeeds(packed, outDirectory);
      expect(await pluginsAfterRestartOnEmptyMarket(packed, seedsDirectory)).toEqual([FAKE_CANVAS]);
      expect(await pluginsAfterRestartOnEmptyMarket(packed)).toEqual([]);
    } finally {
      await rm(outDirectory, { recursive: true, force: true });
    }
  },
);

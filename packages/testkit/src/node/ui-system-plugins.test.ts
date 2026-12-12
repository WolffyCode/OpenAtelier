import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { startHostWithPlugins } from './plugin-fixtures.ts';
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

type Packed = Awaited<ReturnType<typeof packUiSystemPlugins>>;

/** 起一台放进这些包（给了种子目录就带上）的 host，像本机 host 的窗口那样握手，回它下发的版本组。 */
async function helloGroupOf(packages: Packed, seedsDirectory?: string) {
  const host = await startHostWithPlugins({
    plugins: [],
    packages,
    ...(seedsDirectory === undefined ? {} : { seedsDirectory }),
  });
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

/** 版本组里每个插件的 id 和角色。 */
async function uiGroupPluginsOf(packages: Packed) {
  const group = await helloGroupOf(packages);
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
      expect((await helloGroupOf(packed, seedsDirectory))?.requiredRoles).toEqual(['canvas']);
      expect((await helloGroupOf(packed))?.requiredRoles).toEqual([]);
    } finally {
      await rm(outDirectory, { recursive: true, force: true });
    }
  },
);

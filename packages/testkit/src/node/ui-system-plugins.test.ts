import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { startHostWithPlugins } from './plugin-fixtures.ts';
import { connectProtocolClient } from './protocol-client.ts';
import { packUiSystemPlugins } from './ui-system-plugins.ts';

// 仓库的 plugins/ 下现在还没有带 uiRole 的系统插件：拿 0265 的假界面系统插件那一目录的夹具验这条路
const FIXTURE_PLUGINS = fileURLToPath(
  new URL('../../../../tests/fixtures/plugins/', import.meta.url),
);
const FAKE_CANVAS = 'openatelier.test-canvas';
const WINDOW_ID = 'test-window';
// 打一个包、起两台 host
const TEST_TIMEOUT_MS = 60_000;

/** 起一台放进这些包的 host，像本机 host 的窗口那样握手，回版本组里每个插件的 id 和角色。 */
async function uiGroupOf(
  packages: Awaited<ReturnType<typeof packUiSystemPlugins>>,
): Promise<readonly { readonly id: string; readonly role: string }[] | undefined> {
  const host = await startHostWithPlugins({ plugins: [], packages });
  try {
    const client = await connectProtocolClient(host.url);
    try {
      const reply = await client.hello(host.credential, undefined, WINDOW_ID);
      if (reply.t !== 'welcome') {
        throw new Error(`握手被拒：${reply.reason}`);
      }
      return reply.uiGroup?.plugins.map(({ id, role }) => ({ id, role }));
    } finally {
      client.close();
    }
  } finally {
    await host.stop();
  }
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
      expect(await uiGroupOf(packed)).toEqual(expected);
      expect(await uiGroupOf(packed)).toEqual(expected);
    } finally {
      await rm(outDirectory, { recursive: true, force: true });
    }
  },
);

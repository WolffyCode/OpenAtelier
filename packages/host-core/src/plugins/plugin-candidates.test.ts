// 插件仓里装着的插件变成候选（需求 0242）：只取启用着的当前版本，加载前核文件、身份和接口级别，核不过的跳过
import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { PluginKind } from '@openatelier/protocol';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { afterEach, describe, expect, test } from 'vitest';
import { rawPublicKeyOf, signIndex } from '../updates/release-signing.ts';
import { readStoreCandidates } from './plugin-candidates.ts';
import { emptyInstalled, nextInstalled, type InstalledState } from './store/installed-record.ts';
import { PluginStore } from './store/plugin-store.ts';
import { forbiddenTrash } from './store/testing/forbidden-trash.ts';

const runCommand = promisify(execFile);
const VERSION = '1.0.0-beta';
const PAGE_SOURCE = 'export function apply() {}\n';
const testKeys = generateKeyPairSync('ed25519');
const PRIVATE_KEY_PEM = testKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_KEY = rawPublicKeyOf(testKeys.privateKey);
const EXPECTATION = { publicKey: PUBLIC_KEY, pluginApi: PLUGIN_API_LEVELS };

const homes: string[] = [];
afterEach(async () => {
  for (const home of homes.splice(0)) {
    // 版本目录是只读的：先放开再删（测试自己的临时目录）
    await runCommand('chmod', ['-R', 'u+rwx', home]);
    await rm(home, { recursive: true, force: true });
  }
});

interface Installing {
  readonly id: string;
  readonly kind?: PluginKind;
  readonly isSigned?: boolean;
  readonly pageApi?: number;
}

async function placed(store: PluginStore, plugin: Installing): Promise<void> {
  const directory = join(store.paths.staging, plugin.id);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'page.js'), PAGE_SOURCE);
  const manifest = testProductManifestOf({
    id: plugin.id,
    pluginApi: { page: plugin.pageApi ?? PLUGIN_API_LEVELS.page.level },
    files: { 'page.js': createHash('sha256').update(PAGE_SOURCE).digest('hex') },
    fingerprint: `fp-${plugin.id}`,
    version: VERSION,
  });
  const bytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  await writeFile(join(directory, 'plugin.json'), bytes);
  if (plugin.isSigned === true) {
    await writeFile(join(directory, 'plugin.sig'), signIndex(bytes, PRIVATE_KEY_PEM));
  }
  expect(await store.place(plugin.id, VERSION, directory)).toBe('placed');
}

async function storeWith(plugins: readonly Installing[], disabled: readonly string[] = []) {
  const home = await mkdtemp(join(tmpdir(), 'oa-candidates-'));
  homes.push(home);
  const store = new PluginStore({
    home,
    logger: { warn: () => undefined },
    moveToTrash: forbiddenTrash,
  });
  let state: InstalledState = emptyInstalled();
  for (const plugin of plugins) {
    await placed(store, plugin);
    state = nextInstalled(state, {
      type: 'placed',
      id: plugin.id,
      version: VERSION,
      fingerprint: `fp-${plugin.id}`,
      kind: plugin.kind ?? 'personal',
      origin: 'local',
      name: plugin.id,
      confirmedCapabilities: '',
    }).state;
  }
  for (const id of disabled) {
    state = nextInstalled(state, { type: 'disabled', id }).state;
  }
  await store.write(state);
  return store;
}

describe('插件仓里的候选（需求 0242）', () => {
  test('启用着的当前版本：种类、来源照 installed.json，代数从 1 起，目录是版本目录', async () => {
    const store = await storeWith([
      { id: 'tester.greeter' },
      { id: 'openatelier.demo-card', kind: 'official', isSigned: true },
    ]);
    const { candidates, skipped } = await readStoreCandidates(store, EXPECTATION);
    expect(skipped).toEqual([]);
    expect(candidates).toEqual([
      expect.objectContaining({
        id: 'tester.greeter',
        kind: 'personal',
        origin: 'local',
        generation: 1,
        directory: store.versionDirectory('tester.greeter', VERSION),
      }),
      expect.objectContaining({ id: 'openatelier.demo-card', kind: 'official' }),
    ]);
  });

  test('停用着的不取；什么都没装过就是空的', async () => {
    const store = await storeWith([{ id: 'tester.greeter' }], ['tester.greeter']);
    expect(await readStoreCandidates(store, EXPECTATION)).toEqual({ candidates: [], skipped: [] });
    const emptyHome = await mkdtemp(join(tmpdir(), 'oa-candidates-'));
    homes.push(emptyHome);
    const empty = new PluginStore({
      home: emptyHome,
      logger: { warn: () => undefined },
      moveToTrash: forbiddenTrash,
    });
    expect(await readStoreCandidates(empty, EXPECTATION)).toEqual({ candidates: [], skipped: [] });
  });

  test('openatelier. 开头没有我们的签名（plugin.sig 被删了）：跳过，记 impostor', async () => {
    const store = await storeWith([{ id: 'openatelier.demo-card', kind: 'official' }]);
    expect(await readStoreCandidates(store, EXPECTATION)).toEqual({
      candidates: [],
      skipped: [{ id: 'openatelier.demo-card', problem: { code: 'impostor' } }],
    });
  });

  test('文件被改过：跳过，记 files-tampered', async () => {
    const store = await storeWith([{ id: 'tester.greeter' }]);
    // 版本目录装好就是只读的：先改回能写，模拟有人动过它
    const file = join(store.versionDirectory('tester.greeter', VERSION), 'page.js');
    await chmod(file, 0o644);
    await writeFile(file, 'changed');
    const { skipped } = await readStoreCandidates(store, EXPECTATION);
    expect(skipped).toEqual([
      { id: 'tester.greeter', problem: expect.objectContaining({ code: 'files-tampered' }) },
    ]);
  });

  test('用的接口级别比软件新：跳过，记 api-too-new', async () => {
    const tooNew = PLUGIN_API_LEVELS.page.level + 1;
    const store = await storeWith([{ id: 'tester.greeter', pageApi: tooNew }]);
    const { skipped } = await readStoreCandidates(store, EXPECTATION);
    expect(skipped).toEqual([
      { id: 'tester.greeter', problem: expect.objectContaining({ code: 'api-too-new' }) },
    ]);
  });
});

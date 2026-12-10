import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLUGIN_API_LEVEL, PLUGIN_MANIFEST_FORMAT } from '@openatelier/sdk';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  packagedCandidateOf,
  readBundledPlugins,
  readPluginCandidates,
  readPluginDirectory,
} from './plugin-candidates.ts';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'oa-plugin-candidates-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function manifestOf(id: string): string {
  return JSON.stringify({
    formatVersion: PLUGIN_MANIFEST_FORMAT,
    id,
    version: '0.0.0',
    name: id,
    engines: { api: PLUGIN_API_LEVEL },
  });
}

async function writePlugin(
  directory: string,
  plugin: { readonly manifest?: string; readonly halves?: readonly ('host' | 'client')[] },
): Promise<void> {
  await mkdir(directory, { recursive: true });
  if (plugin.manifest !== undefined) {
    await writeFile(join(directory, 'plugin.json'), plugin.manifest);
  }
  for (const half of plugin.halves ?? []) {
    await mkdir(join(directory, 'src', half), { recursive: true });
    await writeFile(
      join(directory, 'src', half, 'index.ts'),
      "export const inject = [];\nexport function apply() {}\nexport const half = 'loaded';\n",
    );
  }
}

async function writeBundled(plugins: readonly object[]): Promise<string> {
  const file = join(root, 'bundled.json');
  await writeFile(file, JSON.stringify({ formatVersion: 1, plugins }));
  return file;
}

describe('出厂清单', () => {
  test('按 id 的名字段找插件目录：有 src/host/index.ts 就有后台半，加载出来就是那个模块', async () => {
    await writePlugin(join(root, 'plugins', 'engine'), {
      manifest: manifestOf('openatelier.engine'),
      halves: ['host'],
    });
    await writePlugin(join(root, 'plugins', 'files'), {
      manifest: manifestOf('openatelier.files'),
      halves: ['client'],
    });
    const bundledFile = await writeBundled([
      { id: 'openatelier.engine', role: 'system', update: 'with-app', dataDir: 'engine' },
      { id: 'openatelier.files', role: 'builtin', update: 'separate' },
    ]);

    const [engine, files] = await readPluginCandidates({
      bundledFile,
      pluginsRoot: join(root, 'plugins'),
    });

    expect(engine).toMatchObject({
      id: 'openatelier.engine',
      reading: { ok: true },
      bundled: { role: 'system', dataDir: 'engine' },
      hasClient: false,
    });
    await expect(engine?.loadHost?.()).resolves.toMatchObject({ half: 'loaded' });
    expect(files).toMatchObject({ hasClient: true, loadHost: undefined });
  });

  test('出厂插件的清单读不出、不是 JSON、id 对不上：照样给候选，清单写错', async () => {
    await writePlugin(join(root, 'plugins', 'missing'), {});
    await writePlugin(join(root, 'plugins', 'garbled'), { manifest: '{ not json' });
    await writePlugin(join(root, 'plugins', 'other'), { manifest: manifestOf('openatelier.else') });
    const bundledFile = await writeBundled(
      ['missing', 'garbled', 'other'].map((name) => ({
        id: `openatelier.${name}`,
        role: 'builtin',
        update: 'separate',
      })),
    );

    const candidates = await readPluginCandidates({
      bundledFile,
      pluginsRoot: join(root, 'plugins'),
    });

    expect(candidates.map(({ reading }) => reading)).toEqual(
      Array.from({ length: 3 }, () =>
        expect.objectContaining({
          ok: false,
          state: 'failed',
          diagnostics: [expect.objectContaining({ code: 'invalid-manifest' })],
        }),
      ),
    );
  });

  test.each([
    ['读不了', undefined],
    ['不是 JSON', '{'],
    ['格式比本机新', JSON.stringify({ formatVersion: 2, plugins: [] })],
    [
      '同一个 id 写两次',
      JSON.stringify({
        formatVersion: 1,
        plugins: [
          { id: 'a.b', role: 'system', update: 'with-app' },
          { id: 'a.b', role: 'system', update: 'with-app' },
        ],
      }),
    ],
  ])('出厂清单%s：启动报错', async (_name, text) => {
    const file = join(root, 'bundled.json');
    if (text !== undefined) {
      await writeFile(file, text);
    }
    await expect(readBundledPlugins(file)).rejects.toThrow(/出厂清单/);
  });
});

describe('第三方插件的目录', () => {
  test('按清单里的 id 认，不在出厂清单里', async () => {
    const directory = join(root, 'demo-backend');
    await writePlugin(directory, { manifest: manifestOf('alice.demo-backend'), halves: ['host'] });

    const demo = await readPluginDirectory(directory);

    expect(demo).toMatchObject({ id: 'alice.demo-backend', bundled: undefined });
  });

  test('清单读不出、或者认不出 id：报错（不知道是哪个插件）', async () => {
    const directory = join(root, 'nameless');
    await writePlugin(directory, { manifest: JSON.stringify({ formatVersion: 1 }) });
    await expect(readPluginDirectory(directory)).rejects.toThrow(/id/);
  });
});

test('发现 shared 只保存加载入口，不提前执行模块', async () => {
  const directory = join(root, 'configured');
  await writePlugin(directory, { manifest: manifestOf('alice.configured'), halves: ['client'] });
  await mkdir(join(directory, 'src', 'shared'));
  await writeFile(
    join(directory, 'src', 'shared', 'index.ts'),
    "throw new Error('shared 尚不可执行');",
  );
  const candidate = await readPluginDirectory(directory);
  expect(candidate.hasClient).toBe(true);
  expect(candidate.loadHost).toBeUndefined();
  expect(candidate.loadShared).toBeTypeOf('function');
  await expect(candidate.loadShared?.()).rejects.toThrow('shared 尚不可执行');
});

function loadHost(): Promise<unknown> {
  return Promise.resolve({ marker: 'host' });
}

describe('打包进 host 的出厂插件（需求 0224）', () => {
  const bundled = { id: 'openatelier.engine', role: 'system', update: 'with-app' } as const;

  test('清单照样校验，两半的加载入口原样留着、不提前执行', async () => {
    const candidate = packagedCandidateOf({
      bundled,
      manifest: JSON.parse(manifestOf('openatelier.engine')),
      hasClient: false,
      loadHost,
    });
    expect(candidate).toMatchObject({ id: 'openatelier.engine', bundled, hasClient: false });
    expect(candidate.reading.ok).toBe(true);
    expect(candidate.loadShared).toBeUndefined();
    expect(await candidate.loadHost?.()).toEqual({ marker: 'host' });
  });

  test('清单里的 id 跟出厂项对不上：照样给候选，清单写错', () => {
    const candidate = packagedCandidateOf({
      bundled,
      manifest: JSON.parse(manifestOf('openatelier.impostor')),
      hasClient: true,
      loadHost: undefined,
    });
    expect(candidate.reading).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'invalid-manifest' }],
    });
  });
});

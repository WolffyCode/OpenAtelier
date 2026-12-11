import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PluginEntry } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { afterEach, describe, expect, test } from 'vitest';
import { rawPublicKeyOf, signIndex } from '../../updates/release-signing.ts';
import { unpackPluginPackage, type Unpacked } from './unpack-plugin.ts';
import { verifyPluginPackage, type PackageExpectation } from './verify-plugin.ts';
import { writeZip, type ZipSource } from './zip.ts';

function newKey() {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: rawPublicKeyOf(privateKey),
  };
}

const OUR_KEY = newKey();
const OTHER_KEY = newKey();
const VERSION = '0.2.0-beta';
const FINGERPRINT = 'fp-demo';
const PLATFORM = 'darwin-arm64';
const OTHER_PLATFORM = 'linux-x64';
const NEWER_LEVEL = PLUGIN_API_LEVELS.page.level + 1;
const OLDER_LEVEL = PLUGIN_API_LEVELS.page.minLevel - 1;
const CONTENT: Readonly<Record<string, string>> = {
  'page.js': 'export function apply() {}\n',
  'assets/图 标.svg': '<svg/>\n',
};

function sha256(bytes: string | Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

interface PackageOptions {
  readonly id: string;
  readonly kind?: 'system';
  readonly pageLevel?: number;
  readonly key?: { readonly privateKeyPem: string };
  readonly hasExtraFile?: boolean;
}

function manifestOf(options: PackageOptions) {
  const files = Object.fromEntries(
    Object.entries(CONTENT).map(([path, text]) => [path, sha256(text)]),
  );
  return {
    formatVersion: 2,
    id: options.id,
    ...(options.kind === undefined ? {} : { kind: options.kind }),
    name: { 'zh-CN': '核包演示', en: 'Verify demo' },
    categories: ['cards'],
    pluginApi: { page: options.pageLevel ?? PLUGIN_API_LEVELS.page.level },
    parts: ['page'],
    registrations: {
      components: [],
      cardTypes: [],
      services: [],
      extensionPoints: [],
      extensions: {},
      commands: [],
      themes: [],
    },
    activation: [],
    inject: { page: [], host: [] },
    imports: { page: {}, host: {} },
    hasNative: false,
    formats: {},
    files,
    fingerprint: FINGERPRINT,
    version: VERSION,
    build: { commit: 'abcd1234', committedAt: '2026-12-11T00:00:00Z' },
    changes: [],
  };
}

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

/** 打一个包、拆开，回拆好的结果。 */
async function unpackedPackage(options: PackageOptions): Promise<Unpacked> {
  const directory = await mkdtemp(join(tmpdir(), '核包 测试-'));
  directories.push(directory);
  const manifestBytes = Buffer.from(`${JSON.stringify(manifestOf(options), null, 2)}\n`);
  const sources: ZipSource[] = [
    ...Object.entries(CONTENT).map(([path, text]) => ({ path, bytes: Buffer.from(text) })),
    { path: 'plugin.json', bytes: manifestBytes },
  ];
  if (options.key !== undefined) {
    sources.push({
      path: 'plugin.sig',
      bytes: signIndex(manifestBytes, options.key.privateKeyPem),
    });
  }
  if (options.hasExtraFile === true) {
    sources.push({ path: 'node_modules/evil.js', bytes: Buffer.from('evil') });
  }
  const file = join(directory, 'p.oaplugin');
  await writeZip(file, sources);
  const unpacked = await unpackPluginPackage(file, join(directory, 'staging'));
  if (!unpacked.ok) {
    throw new Error(JSON.stringify(unpacked.problem));
  }
  return unpacked;
}

function entryOf(overrides: {
  readonly sha256: string;
  readonly kind?: 'system' | 'official';
  readonly version?: string;
  readonly fingerprint?: string;
  readonly platform?: string;
}): PluginEntry {
  return {
    version: overrides.version ?? VERSION,
    commit: 'abcd1234',
    tag: 'plugin-x-v0.2.0-beta',
    publishedAt: '2026-12-11T00:00:00Z',
    files: {
      [overrides.platform ?? 'any']: {
        name: 'p.oaplugin',
        size: 1,
        sha256: overrides.sha256,
        fingerprint: overrides.fingerprint ?? FINGERPRINT,
      },
    },
    kind: overrides.kind ?? 'official',
    name: '核包演示',
    categories: [],
    pluginApi: { page: PLUGIN_API_LEVELS.page.level },
    minApp: '1.0.0-beta',
    requires: { services: {}, plugins: {} },
    provides: { services: [], extensionPoints: [] },
    hasNative: false,
    hasPage: true,
    hasHost: false,
    capabilities: [],
    changes: [],
  };
}

function expectation(overrides: Partial<PackageExpectation> = {}): PackageExpectation {
  return { publicKey: OUR_KEY.publicKey, pluginApi: PLUGIN_API_LEVELS, ...overrides };
}

describe('五关核包（需求 0241）', () => {
  test('没有签名、id 不是我们的前缀：个人插件，回产物清单', async () => {
    const unpacked = await unpackedPackage({ id: 'tester.verify' });
    const result = await verifyPluginPackage(unpacked, expectation());
    expect(result).toMatchObject({ ok: true, kind: 'personal', manifest: { id: 'tester.verify' } });
  });

  test('有我们的签名：官方插件', async () => {
    const unpacked = await unpackedPackage({ id: 'openatelier.verify-card', key: OUR_KEY });
    expect(await verifyPluginPackage(unpacked, expectation())).toMatchObject({
      ok: true,
      kind: 'official',
    });
  });

  test('① 在线装：包的 sha256 跟条目的文件对不上', async () => {
    const unpacked = await unpackedPackage({ id: 'openatelier.verify-card', key: OUR_KEY });
    const listed = {
      id: 'openatelier.verify-card',
      entry: entryOf({ sha256: sha256('别的') }),
      platform: PLATFORM,
    };
    const result = await verifyPluginPackage(unpacked, expectation({ listed }));
    expect(result).toMatchObject({
      ok: false,
      problem: { code: 'package-mismatch', params: { field: 'sha256' } },
    });
  });

  test('① 条目里没有这台主机能取的文件（别的平台、也没有 any）', async () => {
    const unpacked = await unpackedPackage({ id: 'openatelier.verify-card', key: OUR_KEY });
    const entry = entryOf({ sha256: unpacked.sha256, platform: OTHER_PLATFORM });
    const result = await verifyPluginPackage(
      unpacked,
      expectation({ listed: { id: 'openatelier.verify-card', entry, platform: PLATFORM } }),
    );
    expect(result).toMatchObject({ ok: false, problem: { params: { field: 'file' } } });
  });

  test('② 签名核不过（别人的钥匙签的）', async () => {
    const unpacked = await unpackedPackage({ id: 'tester.verify', key: OTHER_KEY });
    expect(await verifyPluginPackage(unpacked, expectation())).toMatchObject({
      ok: false,
      problem: { code: 'bad-signature' },
    });
  });

  test('③ 包里多了清单 files 没列的文件', async () => {
    const unpacked = await unpackedPackage({ id: 'tester.verify', hasExtraFile: true });
    expect(await verifyPluginPackage(unpacked, expectation())).toMatchObject({
      ok: false,
      problem: {
        code: 'bad-package',
        params: { reason: 'extra-file', file: 'node_modules/evil.js' },
      },
    });
  });

  test('④ openatelier. 开头没有我们的签名：冒用官方 id', async () => {
    const unpacked = await unpackedPackage({ id: 'openatelier.verify-card' });
    expect(await verifyPluginPackage(unpacked, expectation())).toMatchObject({
      ok: false,
      problem: { code: 'impostor' },
    });
  });

  test('④ 开发版（没有公钥）：签了名也当没签，官方 id 拒、别的当个人', async () => {
    const official = await unpackedPackage({ id: 'openatelier.verify-card', key: OUR_KEY });
    const personal = await unpackedPackage({ id: 'tester.verify', key: OUR_KEY });
    const devBuild = expectation({ publicKey: null });
    expect(await verifyPluginPackage(official, devBuild)).toMatchObject({
      problem: { code: 'impostor' },
    });
    expect(await verifyPluginPackage(personal, devBuild)).toMatchObject({
      ok: true,
      kind: 'personal',
    });
  });

  test('④ 系统插件：本地导入（没有条目）一律拒', async () => {
    const unpacked = await unpackedPackage({
      id: 'openatelier.verify-service',
      kind: 'system',
      key: OUR_KEY,
    });
    expect(await verifyPluginPackage(unpacked, expectation())).toMatchObject({
      ok: false,
      problem: { code: 'system-not-trusted' },
    });
  });

  test('④ 系统插件：签名、条目是 system 都齐了才过；条目写 official 不过', async () => {
    const unpacked = await unpackedPackage({
      id: 'openatelier.verify-service',
      kind: 'system',
      key: OUR_KEY,
    });
    const listedAs = (kind: 'system' | 'official') => ({
      id: 'openatelier.verify-service',
      entry: entryOf({ sha256: unpacked.sha256, kind, platform: PLATFORM }),
      platform: PLATFORM,
    });
    expect(
      await verifyPluginPackage(unpacked, expectation({ listed: listedAs('system') })),
    ).toMatchObject({
      ok: true,
      kind: 'system',
    });
    expect(
      await verifyPluginPackage(unpacked, expectation({ listed: listedAs('official') })),
    ).toMatchObject({
      problem: { code: 'system-not-trusted' },
    });
  });

  test.each([
    ['id', { id: 'openatelier.other-card' }, {}],
    ['version', {}, { version: '0.3.0-beta' }],
    ['fingerprint', {}, { fingerprint: 'fp-other' }],
    ['kind', {}, { kind: 'system' as const }],
  ])('④ 跟条目对不上：%s', async (field, listedOverrides, entryOverrides) => {
    const unpacked = await unpackedPackage({ id: 'openatelier.verify-card', key: OUR_KEY });
    const listed = {
      id: 'openatelier.verify-card',
      entry: entryOf({ sha256: unpacked.sha256, ...entryOverrides }),
      platform: PLATFORM,
      ...listedOverrides,
    };
    expect(await verifyPluginPackage(unpacked, expectation({ listed }))).toMatchObject({
      ok: false,
      problem: { code: 'package-mismatch', params: { field } },
    });
  });

  test('⑤ 接口级别：比软件的新、比软件还认的最老一级旧，都拒', async () => {
    const newer = await unpackedPackage({ id: 'tester.verify', pageLevel: NEWER_LEVEL });
    const older = await unpackedPackage({ id: 'tester.verify', pageLevel: OLDER_LEVEL });
    expect(await verifyPluginPackage(newer, expectation())).toMatchObject({
      problem: { code: 'api-too-new' },
    });
    expect(await verifyPluginPackage(older, expectation())).toMatchObject({
      problem: { code: 'api-too-old' },
    });
  });

  test('拆好的目录被人删了：系统错误原样抛出', async () => {
    const unpacked = await unpackedPackage({ id: 'tester.verify' });
    await rm(unpacked.directory, { recursive: true });
    await expect(verifyPluginPackage(unpacked, expectation())).rejects.toThrow(/ENOENT/);
  });
});

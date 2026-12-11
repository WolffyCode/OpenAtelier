import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type PluginEntry, productManifestSchema } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import {
  CRASH_ON_IMPORT,
  packPluginFixture,
  PLUGIN_SOURCES,
  type PluginFixtureRequest,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { rawPublicKeyOf } from '../../updates/release-signing.ts';
import { unpackPluginPackage, verifyPluginPackage } from './plugin-package.ts';

// 每个包都要构建、跑一遍记录子进程
const PACKING_TIMEOUT_MS = 120_000;
const testKey = generateKeyPairSync('ed25519').privateKey;
const signingKeyPem = testKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicKey = rawPublicKeyOf(testKey);
const PLATFORM = 'any';

/**
 * 总清单里这个包的条目（核包要对照的那几样）：系统插件只有总清单里也写着「系统」、又签着我们的名，才认（五关第四关）。
 * 真条目由流水线写（K12），这里照包自己的产物清单现拼。
 */
async function listingOf(packed: { file: string; manifestFile: string }) {
  const manifest = productManifestSchema.parse(
    JSON.parse(await readFile(packed.manifestFile, 'utf8')),
  );
  const sha256 = createHash('sha256')
    .update(await readFile(packed.file))
    .digest('hex');
  const name = packed.file.split('/').at(-1) ?? '';
  const file = {
    name,
    size: (await stat(packed.file)).size,
    sha256,
    fingerprint: manifest.fingerprint,
  };
  const entry: PluginEntry = {
    version: manifest.version,
    commit: manifest.build.commit,
    tag: `plugin-${manifest.id}-v${manifest.version}`,
    publishedAt: manifest.build.committedAt,
    files: { [PLATFORM]: file },
    kind: manifest.kind === 'system' ? 'system' : 'official',
    name: manifest.name,
    categories: manifest.categories,
    pluginApi: manifest.pluginApi,
    minApp: '0.0.0-alpha',
    requires: { services: {}, plugins: {} },
    provides: { services: [], extensionPoints: [] },
    hasNative: manifest.hasNative,
    hasPage: manifest.parts.includes('page'),
    hasHost: manifest.parts.includes('host'),
    capabilities: manifest.capabilities ?? [],
    changes: [],
  };
  return { id: manifest.id, entry, platform: PLATFORM };
}

describe('demo 和个人插件夹具现打成包（需求 0243）', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), '插件 夹具 包-'));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function packAndVerify(request: Omit<PluginFixtureRequest, 'outDirectory'>) {
    const packed = await packPluginFixture({ ...request, outDirectory: join(root, 'out') });
    const unpacked = await unpackPluginPackage(packed.file, join(root, 'staging'));
    if (!unpacked.ok) {
      throw new Error(`拆不开：${JSON.stringify(unpacked.problem)}`);
    }
    const verified = await verifyPluginPackage(unpacked, {
      publicKey,
      pluginApi: PLUGIN_API_LEVELS,
      ...(request.signingKeyPem === undefined ? {} : { listed: await listingOf(packed) }),
    });
    return { packed, unpacked, verified };
  }

  test(
    '两个 demo 用测试钥匙签得上、过五关；种类按签名算；同一份源码按别的版本号重打，指纹不变（A3、A4）',
    async () => {
      const service = await packAndVerify({
        source: PLUGIN_SOURCES.demoService,
        version: '0.1.0-beta',
        signingKeyPem,
      });
      expect(service.packed.isSigned).toBe(true);
      expect(service.verified).toMatchObject({ ok: true, kind: 'system' });
      const card = await packAndVerify({
        source: PLUGIN_SOURCES.demoCard,
        version: '0.1.0-beta',
        signingKeyPem,
      });
      expect(card.verified).toMatchObject({ ok: true, kind: 'official' });
      const repacked = await packAndVerify({
        source: PLUGIN_SOURCES.demoService,
        version: '0.2.0-beta',
        signingKeyPem,
      });
      if (!service.verified.ok || !repacked.verified.ok) {
        throw new Error('核不过');
      }
      expect(repacked.verified.manifest.version).toBe('0.2.0-beta');
      expect(repacked.verified.manifest.fingerprint).toBe(service.verified.manifest.fingerprint);
    },
    PACKING_TIMEOUT_MS,
  );

  test(
    '「import 时就让 host 退出」那一版打得出、签得上，后台入口顶上就是退出（A5）',
    async () => {
      const crash = await packAndVerify({
        source: PLUGIN_SOURCES.demoService,
        version: '0.3.0-beta',
        overlay: CRASH_ON_IMPORT,
        signingKeyPem,
      });
      expect(crash.verified).toMatchObject({ ok: true, kind: 'system' });
      const hostCode = await readFile(join(crash.unpacked.directory, 'host.js'), 'utf8');
      expect(hostCode).toContain('OPENATELIER_HOME');
      expect(hostCode).toContain('process.exit(1)');
    },
    PACKING_TIMEOUT_MS,
  );

  test(
    '四个个人插件夹具不签名打得出，按签名算是个人插件（A6）',
    async () => {
      for (const source of [
        PLUGIN_SOURCES.greeterNew,
        PLUGIN_SOURCES.greeterPlain,
        PLUGIN_SOURCES.greeterTakes,
        PLUGIN_SOURCES.badge,
      ]) {
        const { packed, verified } = await packAndVerify({ source, version: '0.1.0-beta' });
        expect(packed.isSigned).toBe(false);
        expect(verified).toMatchObject({ ok: true, kind: 'personal' });
      }
    },
    PACKING_TIMEOUT_MS,
  );
});

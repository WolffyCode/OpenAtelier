import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { type PluginEntry, productManifestSchema } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { packPluginFixture, type PluginFixtureRequest } from '@openatelier/testkit/node';
import { rawPublicKeyOf } from '../../updates/release-signing.ts';
import { unpackPluginPackage, verifyPluginPackage } from './plugin-package.ts';

/** 每个包都要构建、跑一遍记录子进程，用例的时限按它放宽。 */
export const PACKING_TIMEOUT_MS = 120_000;
const testKey = generateKeyPairSync('ed25519').privateKey;
/** 测试钥匙：现打的包用它签，核包认它的公钥。 */
export const TEST_SIGNING_KEY_PEM = testKey.export({ type: 'pkcs8', format: 'pem' }).toString();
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

/**
 * 用 testkit 现打一个包，拆开、过五关（需求 0243、0246）：签了名的照包自己的产物清单现拼一条总清单条目来对照。
 * 包放在 `root/out`，拆在 `root/staging`。
 */
export async function packAndVerify(
  root: string,
  request: Omit<PluginFixtureRequest, 'outDirectory'>,
) {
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

/**
 * 发布流水线测试用的软件条目、已发布的软件和插件 release、清单钥匙（需求 0184、0247）。
 */
import { generateKeyPairSync } from 'node:crypto';
import type { AppEntry } from '@openatelier/protocol';
import { rawPublicKeyOf } from '@openatelier/host-core/release-signing';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import {
  APP_ENTRY_FILE,
  appTagOf,
  pluginManifestNameOf,
  pluginPackageNameOf,
  pluginTagOf,
} from '../release-tags.ts';
import type { FakeReleaseStore } from './fake-release-store.ts';

export const TEST_GITHUB_REPOSITORY = 'example/openatelier';
const ZIP_CONTENT = 'zip';
const SHA256_HEX_LENGTH = 64;

export function zipNameOf(version: string): string {
  return `OpenAtelier-${version}-darwin-arm64.zip`;
}

/** 一版软件的条目；附件 zip 的内容是固定的几个字节。 */
export function appEntryFixture(version: string, overrides: Partial<AppEntry> = {}): AppEntry {
  return {
    version,
    commit: '1a2b3c4d',
    tag: appTagOf(version),
    publishedAt: '2026-12-12T08:00:00.000Z',
    minimumOS: '13.0',
    pluginApi: { level: 1, minLevel: 1 },
    dataFormats: { canvas: 1 },
    files: {
      'darwin-arm64': {
        name: zipNameOf(version),
        size: ZIP_CONTENT.length,
        sha256: 'a'.repeat(SHA256_HEX_LENGTH),
      },
    },
    changes: [],
    ...overrides,
  };
}

/** 往假 GitHub 上放一条已发布的软件 release：zip 和 `app-entry.json` 都在。 */
export function seedApp(store: FakeReleaseStore, entry: AppEntry, targetCommit: string): void {
  store.seed({
    tag: entry.tag,
    targetCommit,
    isPrerelease: true,
    files: {
      [zipNameOf(entry.version)]: ZIP_CONTENT,
      [APP_ENTRY_FILE]: JSON.stringify(entry),
    },
  });
}

/**
 * 往假 GitHub 上放一条已发布的插件 release：包（内容是固定的几个字节）和产物清单（指纹是 `fingerprint`）都在。
 * `hasManifest` 是 false 时只放包，模拟附件不齐。
 */
export function seedPlugin(
  store: FakeReleaseStore,
  plugin: {
    readonly id: string;
    readonly version: string;
    readonly targetCommit: string;
    readonly fingerprint: string;
    readonly hasManifest?: boolean;
  },
): void {
  const { id, version } = plugin;
  const manifest = testProductManifestOf({ id, version, fingerprint: plugin.fingerprint });
  store.seed({
    tag: pluginTagOf(id, version),
    targetCommit: plugin.targetCommit,
    isPrerelease: true,
    files: {
      [pluginPackageNameOf(id, version)]: ZIP_CONTENT,
      ...(plugin.hasManifest === false
        ? {}
        : { [pluginManifestNameOf(id, version)]: JSON.stringify(manifest) }),
    },
  });
}

/** 一把现生成的清单钥匙：私钥 PEM 和软件认的公钥（原始 32 字节的 base64）。 */
export function indexKeyFixture(): { readonly privateKeyPem: string; readonly publicKey: string } {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: rawPublicKeyOf(privateKey),
  };
}

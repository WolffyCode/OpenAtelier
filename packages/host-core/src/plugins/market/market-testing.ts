import { createHash } from 'node:crypto';
import type { PluginEntry, PluginId } from '@openatelier/protocol';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import { signIndex } from '../../updates/release-signing.ts';
import { writeZip, type ZipSource } from '../package/plugin-package.ts';
import { emptyInstalled, nextInstalled, type InstalledState } from '../store/installed-record.ts';
import type { CatalogHost } from './plugin-catalog.ts';
import type { PluginOperationsParts } from './plugin-operations.ts';

const SHA256_OF_NOTHING = createHash('sha256').digest('hex');

function sha256Of(bytes: string | Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 测试用的这台主机：软件 1.0.0-beta、两边接口级别 2～3、平台 darwin-arm64。 */
export const TEST_HOST: CatalogHost = {
  appVersion: '1.0.0-beta',
  pluginApi: { host: { level: 3, minLevel: 2 }, page: { level: 3, minLevel: 2 } },
  platform: 'darwin-arm64',
};

/** 总清单里一个读得懂、能装的插件条目；包的文件名照流水线的写法 `<id>-<版本>.oaplugin`。 */
export function pluginEntryOf(
  id: PluginId,
  version: string,
  changes: Partial<PluginEntry> = {},
): PluginEntry {
  const name = `${id}-${version}.oaplugin`;
  return {
    version,
    commit: '1a2b3c4d',
    tag: `plugin-${id}-v${version}`,
    publishedAt: '2026-12-11T00:00:00.000Z',
    files: { any: { name, size: 0, sha256: SHA256_OF_NOTHING, fingerprint: 'f' } },
    kind: 'official',
    name: { 'zh-CN': id, en: id },
    categories: ['dev'],
    pluginApi: { page: 3 },
    minApp: '1.0.0-beta',
    requires: { services: {}, plugins: {} },
    provides: { services: [], extensionPoints: [] },
    hasNative: false,
    hasPage: true,
    hasHost: false,
    capabilities: [],
    changes: [{ version, title: 'feat: 演示', commit: '1a2b3c4d' }],
    ...changes,
  };
}

/** 装着这几个插件（各自现在用的版本）的 `installed.json`，经状态机「放好了」那条边建。 */
export function installedWith(versions: Readonly<Record<PluginId, string>>): InstalledState {
  return Object.entries(versions).reduce(
    (state, [id, version]) =>
      nextInstalled(state, {
        type: 'placed',
        id,
        version,
        fingerprint: 'f',
        kind: 'system',
        origin: 'market',
        name: { 'zh-CN': id, en: id },
        confirmedCapabilities: 'c',
      }).state,
    emptyInstalled(),
  );
}

/** 手搭一个小插件包要的：产物清单盖在 protocol 那份测试清单上，包里的文件、签名、故意弄坏的地方。 */
export interface TestPluginPackage {
  readonly manifest: Readonly<Record<string, unknown>>;
  /** 包里的文件（不含 plugin.json、plugin.sig）；清单的 `files` 照它算。 */
  readonly content?: Readonly<Record<string, string>>;
  readonly signedBy?: { readonly privateKeyPem: string };
  /** 包里的文件跟清单记的 sha256 对不上（被改过）。 */
  readonly isTampered?: boolean;
  /** 多一个清单里没有的文件。 */
  readonly hasExtraFile?: boolean;
}

const PAGE_CONTENT = { 'page.js': 'export function apply() {}\n' };

/** 手搭一个插件包写到 `zip`（不经打包命令，几毫秒）：核包、在线装、本地导入的单测用。 */
export async function writeTestPluginPackage(
  zip: string,
  request: TestPluginPackage,
): Promise<void> {
  const content = request.content ?? PAGE_CONTENT;
  const files = Object.fromEntries(
    Object.entries(content).map(([path, text]) => [path, sha256Of(text)]),
  );
  const manifest = testProductManifestOf({ files, ...request.manifest });
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  const sources: ZipSource[] = [
    ...Object.entries(content).map(([path, text]) => ({
      path,
      bytes: Buffer.from(request.isTampered === true ? `${text}// 改过\n` : text),
    })),
    { path: 'plugin.json', bytes: manifestBytes },
  ];
  if (request.signedBy !== undefined) {
    sources.push({
      path: 'plugin.sig',
      bytes: signIndex(manifestBytes, request.signedBy.privateKeyPem),
    });
  }
  if (request.hasExtraFile === true) {
    sources.push({ path: 'node_modules/evil.js', bytes: Buffer.from('evil') });
  }
  await writeZip(zip, sources);
}

/** 记顺序的假插件服务：撤掉、换上都记进 `steps`（「撤掉 <id>」「换上 <id>」），换上一律成；插件操作的单测用。 */
export function recordingPluginService(steps: string[]): PluginOperationsParts['plugins'] {
  return {
    remove: async (id) => {
      steps.push(`撤掉 ${id}`);
    },
    useStoreVersion: async (id) => {
      steps.push(`换上 ${id}`);
      return { ok: true };
    },
    loadProblems: () => [],
  };
}

/** 空的检索：总清单里什么都没有。 */
export const EMPTY_CATALOG: PluginOperationsParts['catalog'] = {
  entries: () => new Map(),
  latestOf: () => null,
  hasUpdate: () => false,
};

import { createHash } from 'node:crypto';
import type { PluginEntry, PluginId } from '@openatelier/protocol';
import { emptyInstalled, nextInstalled, type InstalledState } from '../store/installed-record.ts';
import type { CatalogHost } from './plugin-catalog.ts';

const SHA256_OF_NOTHING = createHash('sha256').digest('hex');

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
    pluginApi: { page: 2 },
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

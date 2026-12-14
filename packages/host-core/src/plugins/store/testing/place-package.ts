// 测试帮手（需求 0250、0252）：把打好的插件包直接放进数据目录的插件仓、记成装着，不走「装」（K9）。起在这个数据目录上的 host
// 照真的装载路登记它。只给测试用：经子路径 `@openatelier/host-core/place-package` 导出。
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  OFFICIAL_PLUGIN_ID_PREFIX,
  productManifestSchema,
  type PluginKind,
} from '@openatelier/protocol';
import { MANIFEST_FILE } from '../../package/plugin-package.ts';
import { unpackPluginPackage } from '../../package/unpack-plugin.ts';
import type { StoreEvent } from '../installed-record.ts';
import { PluginStore } from '../plugin-store.ts';
import { forbiddenTrash } from './forbidden-trash.ts';

const QUIET_LOGGER = { warn: (): void => undefined };

// 跟核包算种类同一个意思：系统插件写在清单里，openatelier. 开头的是官方，别的是个人
function kindOf(manifest: { readonly id: string; readonly kind?: string | undefined }): PluginKind {
  if (manifest.kind === 'system') {
    return 'system';
  }
  return manifest.id.startsWith(OFFICIAL_PLUGIN_ID_PREFIX) ? 'official' : 'personal';
}

/** `home` 的插件仓的 `installed.json` 在哪：测试要读它、弄坏它时用。 */
export function installedFileOf(home: string): string {
  return new PluginStore({ home, logger: QUIET_LOGGER, moveToTrash: forbiddenTrash }).paths
    .installedFile;
}

/**
 * 拆开一个插件包、放进 `home` 的插件仓，在 `installed.json` 里记成「已登记」（设计第 10.6 节第 1 条），来源按 `origin`；`isProven` 时再记它
 * 试用过、转正了（第 2、4 条）。放第二个版本时，第一个挪成上一版。同一份已经放过的什么都不做。回插件 id 和版本号。
 * @throws 拆不开、放不进插件仓（同一个版本号、内容不一样）时
 */
export async function placePluginPackage(
  home: string,
  packageFile: string,
  options: {
    readonly isProven?: boolean;
    /** 记成从哪来：不给是插件市场（签了名的系统、官方插件夹具）；没签名的个人插件夹具记成本地导入。 */
    readonly origin?: Extract<StoreEvent, { type: 'placed' }>['origin'];
  } = {},
): Promise<{ readonly id: string; readonly version: string }> {
  const store = new PluginStore({ home, logger: QUIET_LOGGER, moveToTrash: forbiddenTrash });
  await store.ensureStaging();
  const unpacked = await unpackPluginPackage(packageFile, store.paths.staging);
  if (!unpacked.ok) {
    throw new Error(`拆不开 ${packageFile}：${JSON.stringify(unpacked.problem)}`);
  }
  const manifest = productManifestSchema.parse(
    JSON.parse(await readFile(join(unpacked.directory, MANIFEST_FILE), 'utf8')),
  );
  const { id, version } = manifest;
  const placed = await store.place(id, version, unpacked.directory);
  if (placed !== 'placed') {
    // 没放进去时解开的那份还在暂存目录里，由调用方清（plugin-store 的 place）
    await rm(unpacked.directory, { recursive: true, force: true });
  }
  // 同一份已经放过（接着用上次的数据目录再起 host，整次运行的界面系统插件包又放一遍）：上次已经记成装着，不再记一次
  if (placed === 'already-placed') {
    return { id, version };
  }
  if (placed !== 'placed') {
    throw new Error(`${id} ${version} 放不进插件仓：${placed}`);
  }
  const at = new Date().toISOString();
  const events: StoreEvent[] = [
    {
      type: 'placed',
      id,
      version,
      fingerprint: manifest.fingerprint,
      kind: kindOf(manifest),
      origin: options.origin ?? 'market',
      name: manifest.name,
      ...(manifest.icon === undefined ? {} : { icon: manifest.icon }),
      confirmedCapabilities: '',
    },
  ];
  if (options.isProven === true) {
    events.push(
      { type: 'trial-started', id, version, generation: 1, at },
      { type: 'trial-passed', id, version },
    );
  }
  // 只发放进去、试用的事件，没有盘上的数据副作用
  await store.apply(events, { data: [], secrets: () => [] });
  return { id, version };
}

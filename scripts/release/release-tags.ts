/**
 * 发布用的 tag 和附件怎么起名（需求 0184，设计第 5.3 节），只在这里写一次：
 * - 软件 `app-v<完整版本号>`，比如 `app-v0.3.1-beta`；附件 zip 和 `app-entry.json`；
 * - 总清单 `index-<序号>`，附件 `index.json`、`index.json.sig`；
 * - 插件 `plugin-<插件 id>-v<完整版本号>`（需求 0247，设计第 9.2 节第 1 条）；附件包 `<id>-<版本>.oaplugin`、产物清单
 *   `<id>-<版本>.plugin.json`；
 * - 撤回记号 `withdrawn/<被撤回的 tag>`，只是 git 的附注 tag，说明写原因。
 * 会进下载地址的 tag 一律不用 `/`，省得各处编码；只在 git 里用的记号可以用。
 */
import { isFullVersion, type ReleaseChannel } from '@openatelier/sdk';

const APP_TAG_PREFIX = 'app-v';
const INDEX_TAG_PREFIX = 'index-';
export const WITHDRAWN_TAG_PREFIX = 'withdrawn/';
/** 第一次 beta 只发 beta 通道（设计第 3.2 节）。 */
export const PUBLISHED_CHANNEL: ReleaseChannel = 'beta';
/** 每条软件 release 里描述这一版的附件，内容就是总清单里的软件条目。 */
export const APP_ENTRY_FILE = 'app-entry.json';
export const INDEX_FILE = 'index.json';
export const INDEX_SIGNATURE_FILE = 'index.json.sig';
const INDEX_SEQUENCE = /^[1-9]\d*$/;
const PLUGIN_TAG_PREFIX = 'plugin-';
/** 插件 id 里也可能带 `-v`，按最后一个「`-v` 加数字」切。 */
const PLUGIN_TAG_SEPARATOR = /-v(?=\d)/g;
const PLUGIN_PACKAGE_EXTENSION = '.oaplugin';
const PLUGIN_MANIFEST_SUFFIX = '.plugin.json';

export function appTagOf(version: string): string {
  return `${APP_TAG_PREFIX}${version}`;
}

/** 软件 tag 里的完整版本号；不是软件 tag 是 undefined。 */
export function appVersionOfTag(tag: string): string | undefined {
  if (!tag.startsWith(APP_TAG_PREFIX)) {
    return undefined;
  }
  const version = tag.slice(APP_TAG_PREFIX.length);
  return isFullVersion(version) ? version : undefined;
}

export function indexTagOf(sequence: number): string {
  return `${INDEX_TAG_PREFIX}${String(sequence)}`;
}

/** 总清单 tag 里的序号；不是总清单 tag 是 undefined。 */
export function indexSequenceOfTag(tag: string): number | undefined {
  if (!tag.startsWith(INDEX_TAG_PREFIX)) {
    return undefined;
  }
  const sequence = tag.slice(INDEX_TAG_PREFIX.length);
  return INDEX_SEQUENCE.test(sequence) ? Number(sequence) : undefined;
}

export function pluginTagOf(id: string, version: string): string {
  return `${PLUGIN_TAG_PREFIX}${id}-v${version}`;
}

/** 插件 tag 里的插件 id 和完整版本号；不是插件 tag 是 undefined。 */
export function pluginOfTag(
  tag: string,
): { readonly id: string; readonly version: string } | undefined {
  if (!tag.startsWith(PLUGIN_TAG_PREFIX)) {
    return undefined;
  }
  const rest = tag.slice(PLUGIN_TAG_PREFIX.length);
  const separator = [...rest.matchAll(PLUGIN_TAG_SEPARATOR)].at(-1);
  if (separator === undefined || separator.index === 0) {
    return undefined;
  }
  const version = rest.slice(separator.index + separator[0].length);
  return isFullVersion(version) ? { id: rest.slice(0, separator.index), version } : undefined;
}

/** 插件 release 里的包。 */
export function pluginPackageNameOf(id: string, version: string): string {
  return `${id}-${version}${PLUGIN_PACKAGE_EXTENSION}`;
}

/** 插件 release 里的产物清单：就是包里的 `plugin.json`，单独传一份给重算总清单和 plan 读，不用下整个包。 */
export function pluginManifestNameOf(id: string, version: string): string {
  return `${id}-${version}${PLUGIN_MANIFEST_SUFFIX}`;
}

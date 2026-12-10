/**
 * 发布用的 tag 和附件怎么起名（需求 0184，设计第 5.3 节），只在这里写一次：
 * - 软件 `app-v<完整版本号>`，比如 `app-v0.3.1-beta`；附件 zip 和 `app-entry.json`；
 * - 总清单 `index-<序号>`，附件 `index.json`、`index.json.sig`；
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

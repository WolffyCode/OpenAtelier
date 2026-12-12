import type { JsonValue } from '@openatelier/sdk';
import { createContext, useContext } from 'react';

// 同步读的本机偏好（需求 0195、0264）：浮岛停在哪、小地图开没开这类，要在画第一帧之前读到，不然先画在默认位置再跳过去；
// IndexedDB 只能异步读，所以存在 localStorage。内核在工作台起来时把一个主人的偏好一次读好交出去，写回经 `set`，按主人分键。
// 插件以后经 `ctx.prefs` 拿自己那份；壳子里还没变插件的几块记在内核名下，变成插件后换成各自的键，回到默认值一次，不写迁移

const KEY_PREFIX = 'openatelier.prefs/';

/** 壳子的本机偏好记在内核名下（需求 0264）：画布、侧边栏变成插件后换成各自的键，回到默认值一次。 */
export const SHELL_PREFS_OWNER = 'openatelier.shell';
const KEY_SEPARATOR = '/';

/** 读写出错时记一条：传 `runtime.reportError`。读写失败都不往上抛，只是这次打开记不住。 */
export type ReportPrefError = (message: string, error: unknown) => void;

/** 一个主人的本机偏好。 */
export interface Prefs {
  /** 工作台起来那一刻记着的：读不出来、不是合法 JSON 的当没有；认不认得由读的一方核（格式变了当没有，不兼容旧数据）。 */
  readonly initial: Readonly<Record<string, unknown>>;
  /** 记一项；写不进去（禁了本地存储、存满了）记一条，这次打开照样能用，只是下次打开记不住。 */
  set(key: string, value: JsonValue): void;
}

/** 一个主人的一项偏好在 localStorage 里的键。 */
export function prefKeyOf(owner: string, key: string): string {
  return `${KEY_PREFIX}${owner}${KEY_SEPARATOR}${key}`;
}

function storedKeys(): string[] {
  return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter(
    (key) => key !== null,
  );
}

function readAll(prefix: string, report: ReportPrefError): Record<string, unknown> {
  const initial: Record<string, unknown> = {};
  let keys: string[];
  try {
    keys = storedKeys().filter((key) => key.startsWith(prefix));
  } catch (error) {
    // 页面禁了本地存储（隐私模式、沙箱）：用默认值照样能用
    report('界面偏好读不出来，用默认值', error);
    return initial;
  }
  for (const storageKey of keys) {
    const key = storageKey.slice(prefix.length);
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
      initial[key] = parsed;
    } catch (error) {
      report(`界面偏好「${key}」不是合法的 JSON，当没存过`, error);
    }
  }
  return initial;
}

/** 读好一个主人的本机偏好。 */
export function readPrefs(owner: string, report: ReportPrefError): Prefs {
  const prefix = prefKeyOf(owner, '');
  return {
    initial: readAll(prefix, report),
    set: (key, value) => {
      try {
        localStorage.setItem(`${prefix}${key}`, JSON.stringify(value));
      } catch (error) {
        report(`界面偏好「${key}」没存上，只在这次打开里记着`, error);
      }
    },
  };
}

/** 工作台里壳子那份本机偏好。 */
export const ShellPrefsContext = createContext<Prefs | null>(null);

/** 取壳子那份本机偏好：浮岛、画布记位置和开关用。 */
export function useShellPrefs(): Prefs {
  const prefs = useContext(ShellPrefsContext);
  if (prefs === null) {
    throw new Error('本机偏好只能在 Workbench 里面用');
  }
  return prefs;
}

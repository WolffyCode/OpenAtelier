import {
  PLUGIN_FILES_PATH,
  PLUGIN_GENERATION_MARK,
  type HostId,
  type PluginId,
} from '@openatelier/protocol';

/**
 * 页面内核里唯一拼插件文件地址的地方（需求 0242，方案第 2.10 节）。页面一律同源取前端部分：谁发的页面，谁把 `/plugins/`
 * 这一段转给 host（Mac 客户端主进程、Vite 开发服务器、端到端的 testkit），host 的路由不回跨源头。第二版只有提供这个页面的
 * 那台 host（本机 host）能取；别的 host 回 `undefined`，多主机那一版按 hostId 再定转法，口子就是这个函数。
 * 地址用字符串不用 `URL`：client-core 是不带 DOM、不带 Node 的纯核心层，没有 `URL` 这个类型。
 */

/** 拼地址要的页面情况：页面的源（`location.origin`），提供这个页面的本机 host（还没连上是 `null`）。 */
export interface PageContext {
  readonly origin: string;
  readonly localHostId: HostId | null;
}

/** 注册表里一个插件版本的地址那几样。 */
export interface PluginFilesAddress {
  readonly id: PluginId;
  readonly version: string;
  readonly generation: number;
}

/** `hostId` 这台 host 的插件文件从哪取：本机 host 是 `<页面的源>/plugins/`，别的 host 这一版取不了。 */
export function pluginFilesBase(hostId: HostId, context: PageContext): string | undefined {
  if (hostId !== context.localHostId) {
    return undefined;
  }
  return `${context.origin}${PLUGIN_FILES_PATH}`;
}

/** 一个插件版本里 `file`（相对版本目录，用 `/`）的地址：id、版本、文件名每一段各自 `encodeURIComponent`。 */
export function pluginFileUrl(base: string, address: PluginFilesAddress, file: string): string {
  const segments = [
    address.id,
    address.version,
    `${PLUGIN_GENERATION_MARK}${String(address.generation)}`,
    ...file.split('/'),
  ];
  return `${base}${segments.map(encodeURIComponent).join('/')}`;
}

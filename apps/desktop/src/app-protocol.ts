import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LocalHost } from '@openatelier/host/launcher';
import { PLUGIN_FILES_PATH } from '@openatelier/protocol';

const NOT_FOUND = 404;
const SERVICE_UNAVAILABLE = 503;

/** 本机 host 这边要用的：起好时的地址，和现在的地址（重新拉起会换端口）。 */
export type AppProtocolHost = Pick<LocalHost, 'start' | 'current'>;

/** 回 `openatelier://app/…` 要的东西。 */
export interface AppProtocolParts {
  /** 浏览器端构建产物的目录。 */
  readonly webRoot: string;
  /** 本机 host；应用在退出、不起 host 时是 undefined。 */
  readonly localHost: () => Promise<AppProtocolHost | undefined>;
  /** 取一个地址：主进程里是 Electron 的 `net.fetch`（能取 file:）。`method` 不给是 GET。 */
  readonly fetch: (url: string, init?: { readonly method: string }) => Promise<Response>;
  /** 插件文件转不到本机 host（起不来、连不上）时记一笔：回 503 之外留个原因好查。 */
  readonly logUnavailable: (error: unknown) => void;
}

/**
 * `openatelier://app/<路径>` 的回法（需求 0093、0242、0265）：`/plugins/…` 连同请求方法原样转给本机 host（插件的前端部分，页面一律从自己的源
 * 取，方案第 2.10 节），路径不解码、不改写，由 host 按段解码、只回登记着的文件；别的映射到构建产物里的文件，出了产物目录的
 * 一律 404。每次转发都取 host 现在的地址：重新拉起换了端口，转到新端口；还没起好先等起好；起不来、连不上回 503。
 */
export function createAppProtocolHandler(
  parts: AppProtocolParts,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const { pathname, search } = new URL(request.url);
    if (pathname.startsWith(PLUGIN_FILES_PATH)) {
      const localHost = await parts.localHost();
      if (localHost === undefined) {
        return new Response(null, { status: SERVICE_UNAVAILABLE });
      }
      try {
        const endpoint = localHost.current() ?? (await localHost.start());
        // 请求方法原样带上（需求 0265）：页面先 HEAD 探插件的前端部分取不取得到，不带的话到 host 变成 GET、整个文件读一遍
        return await parts.fetch(`http://${new URL(endpoint.address).host}${pathname}${search}`, {
          method: request.method,
        });
      } catch (error) {
        parts.logUnavailable(error);
        return new Response(null, { status: SERVICE_UNAVAILABLE });
      }
    }
    const file = resolve(parts.webRoot, `.${decodeURIComponent(pathname)}`);
    const isInsideRoot = !relative(parts.webRoot, file).startsWith('..');
    if (!isInsideRoot) {
      return new Response(null, { status: NOT_FOUND });
    }
    return parts.fetch(pathToFileURL(file).toString());
  };
}

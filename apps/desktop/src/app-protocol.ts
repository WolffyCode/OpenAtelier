import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLUGIN_FILES_PATH } from '@openatelier/protocol';

const NOT_FOUND = 404;
const SERVICE_UNAVAILABLE = 503;

/** 回 `openatelier://app/…` 要的东西。 */
export interface AppProtocolParts {
  /** 浏览器端构建产物的目录。 */
  readonly webRoot: string;
  /** 本机 host 的地址（`ws://127.0.0.1:<端口>/ws`），起不来（应用在退出）时是 undefined。 */
  readonly localHostAddress: () => Promise<string | undefined>;
  /** 取一个地址：主进程里是 Electron 的 `net.fetch`（能取 file:）。 */
  readonly fetch: (url: string) => Promise<Response>;
}

/**
 * `openatelier://app/<路径>` 的回法（需求 0093、0242）：`/plugins/…` 原样转给本机 host（插件的前端部分，页面一律从自己的源
 * 取，方案第 2.10 节），路径不解码、不改写，由 host 按段解码、只回登记着的文件；别的映射到构建产物里的文件，出了产物目录的
 * 一律 404。
 */
export function createAppProtocolHandler(
  parts: AppProtocolParts,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const { pathname, search } = new URL(request.url);
    if (pathname.startsWith(PLUGIN_FILES_PATH)) {
      const address = await parts.localHostAddress();
      if (address === undefined) {
        return new Response(null, { status: SERVICE_UNAVAILABLE });
      }
      return parts.fetch(`http://${new URL(address).host}${pathname}${search}`);
    }
    const file = resolve(parts.webRoot, `.${decodeURIComponent(pathname)}`);
    const isInsideRoot = !relative(parts.webRoot, file).startsWith('..');
    if (!isInsideRoot) {
      return new Response(null, { status: NOT_FOUND });
    }
    return parts.fetch(pathToFileURL(file).toString());
  };
}

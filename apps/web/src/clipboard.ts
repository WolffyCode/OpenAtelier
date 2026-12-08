import {
  RemoteError,
  type Clipboard,
  type ClipboardErrorCode,
  type PlatformCapabilities,
} from '@openatelier/sdk';

const PERMISSION_DENIED_NAME = 'NotAllowedError';

/** 页面交给工作台的平台能力；当前仅提供文字剪贴板，随 API 可用性变化。 */
export const browserPlatform: PlatformCapabilities = {
  has: (capability) => capability === 'clipboard' && hasBrowserClipboard(),
};

/** 仅探测写文字的 API，不查询或承诺权限；服务和平台能力对象共用同一判断。 */
export function hasBrowserClipboard(): boolean {
  return typeof navigator.clipboard?.writeText === 'function';
}

/** 浏览器和 Mac 渲染进程共用；原生写入前不等待，保留调用方的用户激活。 */
export function createBrowserClipboard(): Clipboard {
  return {
    async writeText(text) {
      if (!hasBrowserClipboard()) {
        throw new RemoteError({ code: 'UNAVAILABLE', message: '当前页面没有剪贴板写入能力' });
      }
      try {
        await navigator.clipboard.writeText(text);
      } catch (cause) {
        const isDenied = cause instanceof Error && cause.name === PERMISSION_DENIED_NAME;
        const code: ClipboardErrorCode = isDenied ? 'PERMISSION_DENIED' : 'INTERNAL';
        throw new RemoteError({ code, message: String(cause) }, { cause });
      }
    },
  };
}

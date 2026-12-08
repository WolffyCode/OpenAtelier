import { RemoteError, type Clipboard } from '@openatelier/sdk';

/** 仅探测写文字的 API，不查询或承诺权限；服务和视图共用同一判断。 */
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
        const isDenied = cause instanceof Error && cause.name === 'NotAllowedError';
        throw new RemoteError(
          { code: isDenied ? 'PERMISSION_DENIED' : 'INTERNAL', message: String(cause) },
          { cause },
        );
      }
    },
  };
}

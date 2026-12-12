import { RemoteError } from '@openatelier/protocol';

/**
 * 「亲手点」在页面这一侧的拦法（设计第 14.3 节）：方法要亲手点（`requiresGesture`），这一下又不在点击、按键里，就拒、不发。
 * 插件经门面调、「界面插件」页签自己调都走这一份（主机侧另有一道，见 host-core 的服务中介）。
 * @throws {@link RemoteError}（`PERMISSION_DENIED`）要亲手点却不在点击、按键里时
 */
export function requireGestureIfAsked(
  member: string,
  method: { readonly requiresGesture?: true | undefined } | undefined,
  isUserGesture: () => boolean,
): void {
  if (method?.requiresGesture === true && !isUserGesture()) {
    throw new RemoteError({
      code: 'PERMISSION_DENIED',
      message: `${member} 要在你亲手点的时候才能调`,
    });
  }
}

import { RemoteError } from '@openatelier/protocol';

/** 系统错误的代号（`ENOENT`、`EXDEV` 这些）；不是系统错误时是 `undefined`。 */
export function systemErrorCodeOf(error: unknown): unknown {
  return error instanceof Error ? Reflect.get(error, 'code') : undefined;
}

/**
 * 读盘、改盘上东西的系统错误翻成协议的错误码：不存在 `NOT_FOUND`、没权限 `PERMISSION_DENIED`、已经有了 `CONFLICT`。
 * 认不出的原样返回，由服务调用入口当成 host 自己出错（`INTERNAL`），系统的错误文字只进日志。
 */
export function remoteErrorOf(error: unknown, path: string): unknown {
  switch (systemErrorCodeOf(error)) {
    case 'ENOENT':
    case 'ENOTDIR':
      return new RemoteError({ code: 'NOT_FOUND', message: `找不到 ${path}` }, { cause: error });
    case 'EACCES':
    case 'EPERM':
      return new RemoteError(
        { code: 'PERMISSION_DENIED', message: `没有权限读写 ${path}` },
        { cause: error },
      );
    case 'ENAMETOOLONG':
      return new RemoteError(
        { code: 'INVALID_INPUT', message: `名字太长：${path}` },
        { cause: error },
      );
    case 'EEXIST':
      return new RemoteError({ code: 'CONFLICT', message: `已经有 ${path} 了` }, { cause: error });
    default:
      return error;
  }
}

/** 照契约，路径是文件、不是目录时跟不存在一样回 `NOT_FOUND`。 */
export function notADirectory(path: string): RemoteError {
  return new RemoteError({ code: 'NOT_FOUND', message: `不是目录：${path}` });
}

/** 入参不对：不是绝对路径、名字不合法、游标不对。 */
export function invalidArgument(message: string): RemoteError {
  return new RemoteError({ code: 'INVALID_INPUT', message });
}

/** 读盘超过时限：macOS 受隐私保护的目录会让读盘一直挂着。 */
export function timedOut(path: string, timeoutMs: number): RemoteError {
  return new RemoteError({
    code: 'TIMEOUT',
    message: `${timeoutMs} 毫秒还读不出 ${path}`,
  });
}

/** 要放过去的地方已经有同名的一项。 */
export function alreadyExists(path: string): RemoteError {
  return new RemoteError({ code: 'CONFLICT', message: `已经有 ${path} 了` });
}

/** 这台电脑的系统上还做不了这件事。 */
export function unavailable(message: string): RemoteError {
  return new RemoteError({ code: 'UNAVAILABLE', message });
}

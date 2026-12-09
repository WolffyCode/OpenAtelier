import type { ErrorCode, RemoteError } from '@openatelier/protocol';

/** 剪贴板写入的失败码；调用方按这三种情况提示，不依赖浏览器异常类型。 */
export type ClipboardErrorCode = Extract<
  ErrorCode,
  'UNAVAILABLE' | 'PERMISSION_DENIED' | 'INTERNAL'
>;

/** 当前客户端的系统剪贴板；只写文字，不读取。 */
export interface Clipboard {
  /**
   * 原样写入文字（允许空串）。从标了 `userGestureOnly` 的模型命令里、在首次 await 前调用；浏览器可能要求安全上下文、焦点和用户激活。
   * Promise 在系统写完后完成。失败为 RemoteError（码为 ClipboardErrorCode）：无 API 是 UNAVAILABLE，权限、焦点或激活被拒是 PERMISSION_DENIED，
   * 其他平台错误是 INTERNAL。调用模型负责显示失败；服务不重试。
   */
  writeText(text: string): Promise<void>;
}

/**
 * `writeText` 失败的 `RemoteError` 属于哪一种：没有剪贴板、被浏览器拒绝照原样，别的码一律算其他错误。拷贝命令按它存下
 * 失败、由视图按字典提示；不是 `RemoteError` 的编程错误由调用方照常抛出。
 */
export function clipboardFailureOf(error: RemoteError): ClipboardErrorCode {
  return error.code === 'UNAVAILABLE' || error.code === 'PERMISSION_DENIED'
    ? error.code
    : 'INTERNAL';
}

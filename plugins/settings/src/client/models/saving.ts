import { RemoteError, type ErrorCode } from '@openatelier/sdk';

/** 为什么没改成：`offline` 没连上后台；`file` 配置文件现在改不了；`unknown` 别的原因，日志里有。 */
export type SaveFailure = 'offline' | 'file' | 'unknown';

const FAILURE_BY_CODE: Partial<Record<ErrorCode, SaveFailure>> = {
  UNAVAILABLE: 'offline',
  UNKNOWN_OUTCOME: 'offline',
  TIMEOUT: 'offline',
  CONFLICT: 'file',
  PERMISSION_DENIED: 'file',
};

/** 改配置抛出来的错误，对用户说成哪一种。 */
export function saveFailureOf(error: unknown): SaveFailure {
  const failure = error instanceof RemoteError ? FAILURE_BY_CODE[error.code] : undefined;
  return failure ?? 'unknown';
}

import { RemoteError } from '@openatelier/sdk';

/** 读文件夹、读文件为什么失败：不在了、没权限、读盘超时、连不上那台电脑、别的。 */
export type ReadFailure = 'notFound' | 'permission' | 'timeout' | 'offline' | 'other';

const FAILURES: Readonly<Partial<Record<string, ReadFailure>>> = {
  NOT_FOUND: 'notFound',
  PERMISSION_DENIED: 'permission',
  TIMEOUT: 'timeout',
  UNAVAILABLE: 'offline',
};

/** 文件服务的错误归成界面要说的哪一种。 */
export function failureOf(error: unknown): ReadFailure {
  if (!(error instanceof RemoteError)) {
    return 'other';
  }
  return FAILURES[error.code] ?? 'other';
}

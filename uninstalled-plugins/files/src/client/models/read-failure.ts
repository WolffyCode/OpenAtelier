import { RemoteError } from '@openatelier/sdk';

/** 读、改盘上的东西为什么没成：不在了、没权限、读盘超时、连不上那台电脑、已经有了、不许这样动、别的。 */
export type ReadFailure =
  'notFound' | 'permission' | 'timeout' | 'offline' | 'conflict' | 'invalid' | 'other';

const FAILURES: Readonly<Partial<Record<string, ReadFailure>>> = {
  NOT_FOUND: 'notFound',
  PERMISSION_DENIED: 'permission',
  TIMEOUT: 'timeout',
  UNAVAILABLE: 'offline',
  CONFLICT: 'conflict',
  INVALID_INPUT: 'invalid',
};

/** 文件服务的错误归成界面要说的哪一种。 */
export function failureOf(error: unknown): ReadFailure {
  if (!(error instanceof RemoteError)) {
    return 'other';
  }
  return FAILURES[error.code] ?? 'other';
}

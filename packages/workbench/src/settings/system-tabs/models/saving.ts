import {
  RemoteError,
  type ConfigChange,
  type ConfigStore,
  type Context,
  type ErrorCode,
  type JsonValue,
} from '@openatelier/sdk';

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

/** 选的就是默认的：从配置里去掉这一项，以后默认变了也跟着变。 */
export function changeOf(path: string, value: JsonValue, defaultValue: JsonValue): ConfigChange {
  return value === defaultValue
    ? { op: 'remove', path: [path] }
    : { op: 'set', path: [path], value };
}

type ConfigCategory = Parameters<ConfigStore['update']>[0];

/** 往一类配置里存几项的函数：存成了是 `null`，没存成说出为什么，原因记进日志（`tabName` 是哪个页签在存）。 */
export function configSaver(
  ctx: Context,
  config: ConfigCategory,
  tabName: string,
): (changes: readonly ConfigChange[]) => Promise<SaveFailure | null> {
  return async (changes) => {
    try {
      await ctx.config.update(config, changes);
      return null;
    } catch (error) {
      ctx.logger('settings').warn(`「${tabName}」没改成`, error);
      return saveFailureOf(error);
    }
  };
}

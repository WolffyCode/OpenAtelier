import { mkdir } from 'node:fs/promises';
import { systemErrorCodeOf } from './fs-errors.ts';

const EXISTS = 'EEXIST';
const PRIVATE_DIRECTORY_MODE = 0o700;

/**
 * 建一个只有自己能进的目录（0700）；已经有了不算错。不连上级一起建：数据目录要是没了，不替用户又建出来一个，
 * 上级不在就照实报找不到。
 * @throws 上级不在、没权限时（系统错误原样抛出）
 */
export async function ensurePrivateDirectory(path: string): Promise<void> {
  try {
    await mkdir(path, { mode: PRIVATE_DIRECTORY_MODE });
  } catch (error) {
    if (systemErrorCodeOf(error) !== EXISTS) {
      throw error;
    }
  }
}

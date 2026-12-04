import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * 本机缓存放哪：门禁的凭据、合并后检查的结果都写在这儿，不入库、不跟着仓库走。
 * 认 `XDG_CACHE_HOME`（设了就用它，便于把缓存挪到别处，测试也用它隔开），默认 `~/.cache`。
 */
export function cacheDir(name: string): string {
  const root = process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache');
  return join(root, 'openatelier', name);
}

/**
 * 发版脚本在一个本地检出上跑 git（需求 0182、0184）：算版本号、核 beta、读撤回记号都经这里，不各写一份。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { environmentWithout, GIT_LOCATION_VARIABLES } from '../lib/git-environment.ts';

/** 自定义 `--format` 时分开记录、分开字段用的控制字符：提交标题、tag 说明里不会出现。 */
export const RECORD_SEPARATOR = '\u001E';
export const FIELD_SEPARATOR = '\u001F';
/** 256 MB：一个大版本里的提交多了，文件列表能有几兆；给足，免得被截断。 */
const GIT_OUTPUT_LIMIT_BYTES = 268_435_456;

/**
 * 在 `repository` 里跑一条 git，返回标准输出（原样，不去首尾空白）。
 * @throws git 以非 0 退出时
 */
export function git(repository: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', repository, ...args], {
    encoding: 'utf8',
    // -C 指的是 repository，不能被继承来的 GIT_DIR 盖掉（钩子里会带）
    env: environmentWithout(GIT_LOCATION_VARIABLES),
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: GIT_OUTPUT_LIMIT_BYTES,
  });
}

/** 只关心成不成的 git（`merge-base --is-ancestor`、`diff --quiet` 这类用退出码回答的）。 */
export function gitSucceeds(repository: string, args: readonly string[]): boolean {
  return (
    spawnSync('git', ['-C', repository, ...args], {
      stdio: 'ignore',
      env: environmentWithout(GIT_LOCATION_VARIABLES),
    }).status === 0
  );
}

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cacheDir } from './cache-dir.ts';

// WebKit 端到端和 Mac 客户端测试不进合并门槛，合进 alpha 之后在单独的 worktree 里检出刚合的提交跑
// （scripts/run-after-merge.ts → scripts/check.ts --after-merge）。
// 跑完把结果写在固定位置，`pnpm check:last` 读它：挂了要一眼看得到是哪个提交、哪一项。

function resultDir(): string {
  return cacheDir('after-merge');
}

function latestPath(): string {
  return join(resultDir(), 'latest.json');
}

/** 一项的结果。 */
interface GateOutcome {
  readonly name: string;
  readonly isPassed: boolean;
}

/** 一次合并后检查的结果。 */
export interface AfterMergeResult {
  readonly isPassed: boolean;
  readonly gates: readonly GateOutcome[];
  /** 挂掉那几项的输出，直接贴在这里，排查不用再跑一遍。 */
  readonly output: string;
  readonly commit: string;
  readonly subject: string;
  /** 被检查的提交是哪个分支上的；合并后检查的 worktree 检出的是分离的提交，由发起的一方告诉它。 */
  readonly branch: string;
  readonly at: string;
  readonly cwd: string;
}

function gitOutput(args: readonly string[]): string {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    // 不在 git 仓库里、或者还没有提交：这几项只是写进结果给人看，缺了不影响判断
    return '';
  }
}

/** 记下这次合并后检查的结果，返回写到了哪。 */
export function writeAfterMergeResult(
  outcome: Pick<AfterMergeResult, 'isPassed' | 'gates' | 'output' | 'branch'>,
): string {
  const result: AfterMergeResult = {
    ...outcome,
    commit: gitOutput(['rev-parse', 'HEAD']),
    subject: gitOutput(['log', '-1', '--format=%s']),
    at: new Date().toISOString(),
    cwd: process.cwd(),
  };
  mkdirSync(resultDir(), { recursive: true });
  const path = join(resultDir(), `${result.commit.slice(0, SHORT_COMMIT)}.json`);
  writeFileSync(path, JSON.stringify(result, null, JSON_INDENT), 'utf8');
  writeFileSync(latestPath(), JSON.stringify(result, null, JSON_INDENT), 'utf8');
  return path;
}

const SHORT_COMMIT = 8;
const JSON_INDENT = 2;

function isResult(value: unknown): value is AfterMergeResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'isPassed' in value &&
    typeof value.isPassed === 'boolean' &&
    'gates' in value &&
    Array.isArray(value.gates) &&
    'commit' in value &&
    typeof value.commit === 'string'
  );
}

/** 最近一次合并后检查的结果；一次都没跑过时是 `undefined`。 */
export function readLatestResult(): AfterMergeResult | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(latestPath(), 'utf8'));
    return isResult(parsed) ? parsed : undefined;
  } catch {
    // 一次都没跑过，或者文件坏了
    return undefined;
  }
}

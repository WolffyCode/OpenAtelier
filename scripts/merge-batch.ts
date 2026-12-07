/**
 * 攒一批一起合进 alpha（需求 0096）：`pnpm merge:batch <分支>[=<合并标题>] … [--dry-run]`，在主检出（alpha）里跑。
 * 在批次 worktree（主检出旁边的 OpenAtelier-batch）里把各分支按顺序 --no-ff 合到 `batch/<时刻>` 上，跑一遍合并门槛；
 * 挂了找出是哪份踢掉、其余重来（scripts/lib/batch-run.ts）。过了把 alpha 快进到批次分支、推送、跑一次合并后检查。
 * 每份分支要先在自己的 worktree 跑过 `pnpm check:quick`。一台机器同一时间只跑一个批次。--dry-run 只走到门槛，不动 alpha。
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseBatchArgs, type BatchEntry } from './lib/batch-args.ts';
import {
  landBatch,
  runBatch,
  type BatchDeps,
  type BatchResult,
  type GateOutcome,
} from './lib/batch-run.ts';
import { cacheDir } from './lib/cache-dir.ts';
import { readReceipt } from './lib/check-receipt.ts';
import { describeQueue, holdMachineLock } from './lib/machine-lock.ts';

const BATCH_WORKTREE = 'OpenAtelier-batch';
const BATCH_LOCK_PATH = join(tmpdir(), 'openatelier-merge-batch.lock');
const BASE_REF = 'origin/alpha';
// 批次在新的 alpha 上最多重攒几次：攒批期间有人用老办法合了，alpha 动了
const MAX_REBUILDS = 2;
const SHORT_COMMIT = 7;
// argv 的前两项是 node 和这个脚本的路径
const ARGUMENTS_START = 2;
const PAD = 2;

function git(
  args: readonly string[],
  cwd: string,
): { readonly isOk: boolean; readonly output: string } {
  try {
    const output = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { isOk: true, output: output.trim() };
  } catch (error) {
    const stderr =
      error instanceof Error && 'stderr' in error ? String(error.stderr) : String(error);
    return { isOk: false, output: stderr.trim() };
  }
}

function gitOrExit(args: readonly string[], cwd: string): string {
  const result = git(args, cwd);
  if (!result.isOk) {
    console.error(`git ${args.join(' ')} 没成：${result.output}`);
    process.exit(1);
  }
  return result.output;
}

function two(value: number): string {
  return String(value).padStart(PAD, '0');
}

// 时刻写成 20261207-013000，批次分支和输出目录都用它
function batchId(): string {
  const now = new Date();
  const date = `${String(now.getFullYear())}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  return `${date}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/** 在批次 worktree 现在检出的代码上跑一轮合并门槛，输出存进这一批的目录。 */
function gateRunner(worktree: string, logDir: string): (label: string) => Promise<GateOutcome> {
  return (label) => {
    const logPath = join(logDir, `${label}.log`);
    const log = createWriteStream(logPath);
    spawnSync('pnpm', ['install', '--frozen-lockfile', '--offline'], {
      cwd: worktree,
      stdio: 'ignore',
    });
    console.log(`  跑门槛：${label}`);
    return new Promise((resolve) => {
      const child = spawn('pnpm', ['run', '--silent', 'check:merge'], { cwd: worktree });
      child.stdout.pipe(log);
      child.stderr.pipe(log);
      child.on('close', (code) => {
        log.end();
        console.log(`  ${code === 0 ? '过了' : '没过'}：${label}`);
        resolve({ isPassed: code === 0, logPath });
      });
    });
  };
}

function branchProblems(repo: string): BatchDeps['checkBranch'] {
  return (branch, base) => {
    const result = spawnSync(
      'node',
      ['scripts/check-branch.ts', '--branch', branch, '--base', base],
      {
        cwd: repo,
        encoding: 'utf8',
      },
    );
    if (result.status === 0) {
      return [];
    }
    return result.stderr.split('\n').filter((line) => line.trim() !== '');
  };
}

function hasReceipt(tree: string): boolean {
  return (
    (readReceipt({ tree, scope: 'quick' }) ?? readReceipt({ tree, scope: 'merge' })) !== undefined
  );
}

/** 主检出能不能开始攒批：在 alpha、没有没提交的改动、跟 origin/alpha 一致。不能时回原因。 */
function mainCheckoutProblem(repo: string): string | undefined {
  if (gitOrExit(['branch', '--show-current'], repo) !== 'alpha') {
    return '要在主检出的 alpha 上跑';
  }
  if (gitOrExit(['status', '--porcelain'], repo) !== '') {
    return '主检出有没提交的改动';
  }
  const isBehind =
    gitOrExit(['rev-parse', 'alpha'], repo) !== gitOrExit(['rev-parse', BASE_REF], repo);
  return isBehind
    ? 'alpha 跟 origin/alpha 不一致：先 git pull --ff-only origin alpha，本地多出来的先推送'
    : undefined;
}

function depsFor(
  repo: string,
  batch: { readonly id: string; readonly baseRef: string },
): BatchDeps {
  const { id, baseRef } = batch;
  const worktree = join(dirname(repo), BATCH_WORKTREE);
  if (!existsSync(worktree)) {
    gitOrExit(['worktree', 'add', '--detach', worktree, baseRef], repo);
  }
  const logDir = join(cacheDir('merge-batch'), id);
  mkdirSync(logDir, { recursive: true });
  return {
    repo,
    worktree,
    baseRef,
    batchBranch: `batch/${id}`,
    git,
    runGate: gateRunner(worktree, logDir),
    checkBranch: branchProblems(repo),
    hasReceipt,
    log: (line) => console.log(`  ${line}`),
  };
}

function report(result: BatchResult): void {
  console.log('\n合到批次上的：');
  for (const each of result.merged) {
    console.log(`  ${each.commit.slice(0, SHORT_COMMIT)}  ${each.branch}  ${each.title}`);
  }
  if (result.kicked.length > 0) {
    console.log('踢出去的：');
    for (const each of result.kicked) {
      console.log(
        `  ${each.branch}：${each.reason}${each.logPath === undefined ? '' : `（门槛输出：${each.logPath}）`}`,
      );
    }
  }
  if (result.flakyRuns.length > 0) {
    console.log(`偶发（挂一次、再跑过了）：${result.flakyRuns.join('、')}`);
  }
}

/** 快进 alpha、推送；回能不能算合成了。alpha 动了回 `undefined`，由调用方重攒。 */
function land(result: BatchResult, deps: BatchDeps): boolean | undefined {
  gitOrExit(['fetch', '-q', 'origin'], deps.repo);
  const landed = landBatch({ tip: result.tip ?? '', base: result.base }, deps);
  if (!landed.isLanded) {
    console.error(`没合：${landed.reason}`);
    return landed.reason.includes('动过') ? undefined : false;
  }
  gitOrExit(['push', '-q', 'origin', 'alpha'], deps.repo);
  console.log(`\nalpha 已快进到 ${result.tip?.slice(0, SHORT_COMMIT) ?? ''} 并推送`);
  return true;
}

/** 合进去以后跑一次合并后检查：它在自己的 worktree 里跑，主检出和批次锁这时已经空出来了（需求 0099）。 */
function runAfterMerge(repo: string): void {
  console.log('接着跑合并后检查（结果用 pnpm check:last 看）');
  const afterMerge = spawnSync('pnpm', ['run', '--silent', 'check:after-merge'], {
    cwd: repo,
    stdio: 'inherit',
  });
  console.log(
    afterMerge.status === 0 ? '合并后检查过了' : '合并后检查没过，挂的那几项看 pnpm check:last',
  );
}

async function main(): Promise<number> {
  const args = parseBatchArgs(process.argv.slice(ARGUMENTS_START));
  const repo = gitOrExit(['rev-parse', '--show-toplevel'], process.cwd());
  gitOrExit(['fetch', '-q', 'origin'], repo);
  // 只试不合时不动主检出，在哪个 worktree 跑都行
  const problem = args.isDryRun ? undefined : mainCheckoutProblem(repo);
  if (problem !== undefined) {
    console.error(problem);
    return 1;
  }
  const release = await holdMachineLock({
    label: 'pnpm merge:batch',
    lockPath: BATCH_LOCK_PATH,
    onWait: (queue) => console.log(describeQueue(queue)),
  });
  const deps = depsFor(repo, { id: batchId(), baseRef: args.baseRef });
  let outcome: BatchOutcome = { exitCode: 1, isLanded: false };
  try {
    outcome = await batchRounds(args.entries, { deps, isDryRun: args.isDryRun });
  } finally {
    git(['checkout', '-q', '--detach'], deps.worktree);
    git(['branch', '-D', deps.batchBranch], repo);
    release();
  }
  if (outcome.isLanded) {
    runAfterMerge(repo);
  }
  return outcome.exitCode;
}

/** 攒批的结局：退出码（有踢出的、没合成的是 1），以及 alpha 有没有快进。 */
interface BatchOutcome {
  readonly exitCode: number;
  readonly isLanded: boolean;
}

/** 攒批、合进去；alpha 在这期间动了就在新的 alpha 上把合上去的那几份重攒，最多 {@link MAX_REBUILDS} 次。 */
async function batchRounds(
  initial: readonly BatchEntry[],
  run: { readonly deps: BatchDeps; readonly isDryRun: boolean },
): Promise<BatchOutcome> {
  let entries = initial;
  for (let round = 0; round <= MAX_REBUILDS; round += 1) {
    const result = await runBatch(entries, run.deps);
    report(result);
    const hasKicked = result.kicked.length > 0;
    if (run.isDryRun || result.tip === null) {
      return { exitCode: hasKicked || result.tip === null ? 1 : 0, isLanded: false };
    }
    const isLanded = land(result, run.deps);
    if (isLanded !== undefined) {
      return { exitCode: isLanded && !hasKicked ? 0 : 1, isLanded };
    }
    entries = result.merged.map(({ branch, title }) => ({ branch, title }));
    console.log('alpha 动过，在新的 alpha 上重攒合上去的这几份');
  }
  return { exitCode: 1, isLanded: false };
}

try {
  process.exit(await main());
} catch (error) {
  // 参数不对、git 没成这类：只打印原因，不甩调用栈
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

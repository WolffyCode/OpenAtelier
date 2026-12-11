import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cacheDir } from './cache-dir.ts';

// 合并门禁刚在分支上跑过一遍，合并结果的代码跟那时一模一样时就没必要再跑一遍：
// 跑完记一张「凭据」，记下当时被检查的那棵树的指纹；合并钩子算出合并结果的树指纹，对得上就沿用。
// 树里包含 package.json、scripts/、各种配置，所以检查本身改了树也会变，凭据自然失效。

/**
 * 凭据的格式版本。门禁的组成（跑哪几项）或者凭据的字段变了就加一，旧凭据随之全部失效。
 * 门禁脚本本身的改动不用动它：那些文件在树里，树指纹已经跟着变了。
 * 加了一的那份分支要单合：攒批命令跑的是 alpha 上的旧代码，认不得新格式的凭据（docs/development.md「合回 alpha」）。
 */
const RECEIPT_VERSION = 5;
/** 打印时树指纹取前几位。 */
const SHORT_TREE = 8;

/** 一张凭据：哪棵树、什么时候、在哪跑的、跑的是哪一套门禁。 */
export interface CheckReceipt {
  readonly version: number;
  /** 被检查的那棵树的指纹（`git write-tree`，含当时没提交的改动）。 */
  readonly tree: string;
  /** 跑的是哪一套门禁，比如 `merge`。 */
  readonly scope: string;
  /** 这一轮是全量，还是按改动挑着跑的（需求 0098）；挑着跑的，合并后检查要补跑全量。 */
  readonly isFull: boolean;
  /**
   * 挑测试时改动从哪个提交算起（scripts/lib/git.ts 的 changeBase）。同一棵树跟不同的提交比，挑出来的测试不一样，
   * 挑着跑的凭据只能给基点相同的那一次沿用（需求 0236）。
   */
  readonly base: string;
  /** 跑完的时间，ISO 格式，打印给人看。 */
  readonly at: string;
  /** 在哪个 worktree 跑的，排查时有用。 */
  readonly cwd: string;
}

function gitOutput(args: readonly string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync('git', args, { encoding: 'utf8', env: { ...process.env, ...env } }).trim();
}

/**
 * 当前工作树的指纹：把工作树（含没提交的改动、不含 .gitignore 忽略的）写进一个临时索引再算树。
 * 用临时索引，不碰调用方自己的暂存区。
 */
export function worktreeTree(): string {
  const indexDir = mkdtempSync(join(tmpdir(), 'openatelier-tree-'));
  const env = { GIT_INDEX_FILE: join(indexDir, 'index') };
  try {
    gitOutput(['read-tree', 'HEAD'], env);
    gitOutput(['add', '-A'], env);
    return gitOutput(['write-tree'], env);
  } finally {
    rmSync(indexDir, { recursive: true, force: true });
  }
}

// 凭据放在本机缓存目录里，文件名就是树的指纹
function receiptPath(tree: string): string {
  return join(cacheDir('check-receipts'), `${tree}.json`);
}

/** 门禁全过之后记一张凭据。 */
export function writeReceipt(run: {
  readonly scope: string;
  readonly isFull: boolean;
  readonly base: string;
}): CheckReceipt {
  const receipt: CheckReceipt = {
    version: RECEIPT_VERSION,
    tree: worktreeTree(),
    scope: run.scope,
    isFull: run.isFull,
    base: run.base,
    at: new Date().toISOString(),
    cwd: process.cwd(),
  };
  mkdirSync(cacheDir('check-receipts'), { recursive: true });
  writeFileSync(receiptPath(receipt.tree), JSON.stringify(receipt), 'utf8');
  return receipt;
}

function hasText(value: object, key: string): boolean {
  return key in value && typeof Reflect.get(value, key) === 'string';
}

function isReceipt(value: unknown): value is CheckReceipt {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const hasVersion = 'version' in value && typeof value.version === 'number';
  const hasIsFull = 'isFull' in value && typeof value.isFull === 'boolean';
  return (
    hasVersion &&
    hasIsFull &&
    ['tree', 'scope', 'base', 'at', 'cwd'].every((key) => hasText(value, key))
  );
}

/**
 * 这棵树有没有现成的凭据：文件名就是树的指纹，内容还要对得上版本、作用域和指纹本身。
 * 给了 base（要沿用凭据、不再跑时）：挑着跑的凭据还得是跟同一个提交比的，全量的不看基点。
 * 对不上（树变了、格式换了代、基点不同、根本没跑过）就返回 `undefined`，调用方照常跑。
 */
export function readReceipt(options: {
  readonly tree: string;
  readonly scope: string;
  readonly base?: string;
}): CheckReceipt | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(receiptPath(options.tree), 'utf8'));
  } catch {
    // 没这张凭据、或者文件坏了：当作没跑过，照常跑一遍
    return undefined;
  }
  if (!isReceipt(parsed)) {
    return undefined;
  }
  const isSameBase = options.base === undefined || parsed.isFull || parsed.base === options.base;
  const isMatch =
    parsed.version === RECEIPT_VERSION &&
    parsed.tree === options.tree &&
    parsed.scope === options.scope &&
    isSameBase;
  return isMatch ? parsed : undefined;
}

/** 沿用凭据时打印给人看的一句话。 */
export function describeReceipt(receipt: CheckReceipt): string {
  const when = new Date(receipt.at).toLocaleString('zh-CN');
  const tree = receipt.tree.slice(0, SHORT_TREE);
  return `沿用分支上 ${when} 的检查结果（代码跟那时一模一样，树 ${tree}，在 ${receipt.cwd} 跑的）`;
}

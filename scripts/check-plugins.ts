import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { comparePluginBaseline, readPluginBaseline } from './lib/plugin-baseline.ts';
import {
  BASE_BRANCH,
  branchNameOfRef,
  changeBase,
  fileAt,
  listChangesSince,
  listRepositoryFiles,
  mergingRef,
  type ChangedFile,
} from './lib/git.ts';
import { isPendingPath, PENDING_PATHS } from './lib/pending-plugins.ts';
import { scanPlugins } from './lib/plugin-repository.ts';

const BASELINE_PATH = 'scripts/plugins-baseline.json';
const PENDING_LIST_PATH = 'scripts/lib/pending-plugins.ts';
const JSON_INDENT = 2;
// 名单文件里写的路径：单引号里、以仓库的这几个顶层目录开头的字符串
const LISTED_PATH = /'((?:plugins|tests|apps|packages|scripts)\/[^']+)'/g;

/** 名单文件的源码里写着的路径（读比较基准那一版的名单用，那一版不能 import）。 */
export function pendingPathsIn(listSource: string): string[] {
  return [...listSource.matchAll(LISTED_PATH)].map((match) => match[1] ?? '');
}

/**
 * 待改造名单本身的门禁（需求 0242）：只减不加；名单里的路径都在；名单里的路径没有改动（删除除外）。改造完一个插件要在
 * 同一次改动里把它从名单删掉，删掉以后它的改动就不算名单里的了。
 */
export function pendingListProblems(check: {
  readonly pendingPaths: readonly string[];
  readonly basePendingPaths: readonly string[];
  readonly changes: readonly ChangedFile[];
  readonly exists: (path: string) => boolean;
}): string[] {
  const problems: string[] = [];
  for (const added of check.pendingPaths.filter((path) => !check.basePendingPaths.includes(path))) {
    problems.push(`待改造名单只减不加：新加了 ${added}`);
  }
  for (const missing of check.pendingPaths.filter((path) => !check.exists(path))) {
    problems.push(`待改造名单里的 ${missing} 不存在：删掉了就同时从名单删掉`);
  }
  for (const { path, isDeleted } of check.changes) {
    if (!isDeleted && isPendingPath(path, check.pendingPaths)) {
      problems.push(
        `${path} 在待改造名单里，冻结着不能改；改造完要在同一次改动里把它从名单删掉（${PENDING_LIST_PATH}）`,
      );
    }
  }
  return problems;
}

// alpha 合进集成分支时（同步 alpha），带进来的改动是 alpha 上已经过了门禁的，名单管不着
function isMergingAlpha(): boolean {
  const incoming = mergingRef();
  return incoming !== undefined && branchNameOfRef(incoming) === BASE_BRANCH;
}

// 比较基准上那一版名单：基准上还没有名单（0242 合进来之前）就当跟现在一样，不算新加
function basePendingPaths(base: string): readonly string[] {
  const source = fileAt(base, PENDING_LIST_PATH);
  return source === undefined ? PENDING_PATHS : pendingPathsIn(source);
}

function pendingGateProblems(): string[] {
  if (isMergingAlpha()) {
    return [];
  }
  const base = changeBase();
  return pendingListProblems({
    pendingPaths: PENDING_PATHS,
    basePendingPaths: basePendingPaths(base),
    changes: listChangesSince(base),
    exists: existsSync,
  });
}

if (import.meta.main) {
  let repositoryFiles: string[];
  let listProblems: string[];
  try {
    repositoryFiles = listRepositoryFiles();
    listProblems = pendingGateProblems();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`无法读仓库的文件和改动（请在可读取的 Git 仓库根目录运行）：${message}`);
    process.exit(1);
  }
  const problems = scanPlugins(process.cwd(), repositoryFiles, PENDING_PATHS);
  let baseline = readPluginBaseline(readFileSync(BASELINE_PATH, 'utf8'));
  if (process.argv.includes('--lower-baseline')) {
    baseline = comparePluginBaseline(problems, baseline).lowered;
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, JSON_INDENT)}\n`);
  }
  const { failures } = comparePluginBaseline(problems, baseline);
  for (const problem of problems) {
    const status =
      baseline[`${problem.rule}|${problem.path}`] === undefined ? problem.severity : '基线';
    console.log(`${status} ${problem.path}:${problem.line} [${problem.rule}] ${problem.message}`);
  }
  const allFailures = [...failures, ...listProblems];
  allFailures.forEach((failure) => console.error(failure));
  console.log(allFailures.length === 0 ? '插件合规检查通过' : '插件合规检查失败');
  process.exitCode = allFailures.length === 0 ? 0 : 1;
}

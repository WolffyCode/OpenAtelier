import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { comparePluginBaseline, readPluginBaseline } from './lib/plugin-baseline.ts';
import {
  BASE_BRANCH,
  branchNameOfRef,
  changeBaseWithSource,
  fileAt,
  listChangesSince,
  listLongLivedRefs,
  listRepositoryFiles,
  mergingRef,
  type ChangedFile,
} from './lib/git.ts';
import { isPendingPath, PENDING_PATHS } from './lib/pending-plugins.ts';
import { scanPlugins } from './lib/plugin-repository.ts';

const BASELINE_PATH = 'scripts/plugins-baseline.json';
const PENDING_LIST_PATH = 'scripts/lib/pending-plugins.ts';
const JSON_INDENT = 2;
const SHORT_COMMIT_LENGTH = 8;
// 名单文件里写的路径：单引号里、以仓库的这几个顶层目录开头的字符串
const LISTED_PATH = /'((?:plugins|tests|apps|packages|scripts)\/[^']+)'/g;

/** 名单文件的源码里写着的路径（读比较基准那一版的名单用，那一版不能 import）。 */
export function pendingPathsIn(listSource: string): string[] {
  return [...listSource.matchAll(LISTED_PATH)].map((match) => match[1] ?? '');
}

/** 名单门禁跟哪一版比：基准的提交、取自哪里、那一版名单里的路径（基准上还没有名单、这次是引入名单时是 undefined）。 */
export interface PendingListBase {
  readonly commit: string;
  readonly from: string;
  readonly pendingPaths: readonly string[] | undefined;
}

/**
 * 待改造名单本身的门禁（需求 0242）：只减不加；名单里的路径都在；名单里的路径没有改动（删除除外）。改造完一个插件要在
 * 同一次改动里把它从名单删掉，删掉以后它的改动就不算名单里的了。引入名单的这一次只核路径都在：冻结从名单进了长期分支
 * 起算，这一次要把依赖冻结插件的用例拆进单独的文件放进名单。每条报错末尾写上比较基准，基准取错时一眼看得出。
 */
export function pendingListProblems(check: {
  readonly pendingPaths: readonly string[];
  readonly base: PendingListBase;
  readonly changes: readonly ChangedFile[];
  readonly exists: (path: string) => boolean;
}): string[] {
  const problems: string[] = [];
  for (const missing of check.pendingPaths.filter((path) => !check.exists(path))) {
    problems.push(`待改造名单里的 ${missing} 不存在：删掉了就同时从名单删掉`);
  }
  const basePaths = check.base.pendingPaths;
  const isIntroducingList = basePaths === undefined;
  for (const added of isIntroducingList
    ? []
    : check.pendingPaths.filter((path) => !basePaths.includes(path))) {
    problems.push(`待改造名单只减不加：新加了 ${added}`);
  }
  for (const { path, isDeleted } of isIntroducingList ? [] : check.changes) {
    if (!isDeleted && isPendingPath(path, check.pendingPaths)) {
      problems.push(
        `${path} 在待改造名单里，冻结着不能改；改造完要在同一次改动里把它从名单删掉（${PENDING_LIST_PATH}）`,
      );
    }
  }
  const baseNote = `（比较基准 ${check.base.commit.slice(0, SHORT_COMMIT_LENGTH)}，取自 ${check.base.from}）`;
  return problems.map((problem) => `${problem}${baseNote}`);
}

/** 比较基准那一版名单：读到了是里面的路径（引入名单的这一次是 undefined）；基准取错了是已经有名单的那条长期分支。 */
export type BaseList =
  | { readonly ok: true; readonly pendingPaths: readonly string[] | undefined }
  | { readonly ok: false; readonly refWithList: string };

/**
 * 比较基准那一版名单。基准上没有名单时：长期分支上都还没有，就是引入名单的这一次（0242 自己）；某条长期
 * 分支上已经有了，说明基准取错了（本地分支太旧，挑到了名单进来之前的提交），这时放行会让新加的条目漏过去，判取错。
 */
export function baseListOf(found: {
  readonly baseSource: string | undefined;
  readonly longLivedRefs: readonly string[];
  readonly hasList: (ref: string) => boolean;
}): BaseList {
  if (found.baseSource !== undefined) {
    return { ok: true, pendingPaths: pendingPathsIn(found.baseSource) };
  }
  const refWithList = found.longLivedRefs.find((ref) => found.hasList(ref));
  return refWithList === undefined
    ? { ok: true, pendingPaths: undefined }
    : { ok: false, refWithList };
}

// alpha 合进集成分支时（同步 alpha），带进来的改动是 alpha 上已经过了门禁的，名单管不着。只认按分支名合并：按提交号合
// alpha 认不出，照常核名单
function isMergingAlpha(): boolean {
  const incoming = mergingRef();
  return incoming !== undefined && branchNameOfRef(incoming) === BASE_BRANCH;
}

function pendingGateProblems(): string[] {
  if (isMergingAlpha()) {
    return [];
  }
  const { commit, from } = changeBaseWithSource();
  const baseList = baseListOf({
    baseSource: fileAt(commit, PENDING_LIST_PATH),
    longLivedRefs: listLongLivedRefs(),
    hasList: (ref) => fileAt(ref, PENDING_LIST_PATH) !== undefined,
  });
  if (!baseList.ok) {
    const shortCommit = commit.slice(0, SHORT_COMMIT_LENGTH);
    return [
      `比较基准 ${shortCommit}（取自 ${from}）上没有待改造名单，${baseList.refWithList} 上已经有了：本地分支太旧，先 git fetch 并更新本地分支，或者 --base ${baseList.refWithList}`,
    ];
  }
  return pendingListProblems({
    pendingPaths: PENDING_PATHS,
    base: { commit, from, pendingPaths: baseList.pendingPaths },
    changes: listChangesSince(commit),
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

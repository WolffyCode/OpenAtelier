// 攒一批一起合（需求 0096）：把几份分支按顺序 --no-ff 合到一条批次分支上，跑一遍门槛；挂了先再跑一次排除偶发，
// 还挂就按「前 k 份」对半找出第一个让门槛挂的分支踢出去，其余重新合上去再过门槛。git、门槛、分支检查、凭据都从参数传进来，
// 单测换成临时仓库和假门槛；scripts/merge-batch.ts 接上真的
import { mergeTitleOf, type BatchEntry } from './batch-args.ts';
import { findFirstFailing } from './batch-search.ts';
import { isValidSubject } from './commit-message.ts';

/** 一次 git 调用的结果：成没成，和输出（没成时是错误信息）。 */
interface GitResult {
  readonly isOk: boolean;
  readonly output: string;
}

/** 一轮门槛的结果，和输出存在哪。 */
export interface GateOutcome {
  readonly isPassed: boolean;
  readonly logPath: string;
}

/** 攒批要用到的外部能力。 */
export interface BatchDeps {
  /** 主检出（`alpha` 在这里）。 */
  readonly repo: string;
  /** 批次 worktree：批次分支建在这里、门槛在这里跑。 */
  readonly worktree: string;
  /** 从哪个引用拉批次分支，平时是 `origin/alpha`。 */
  readonly baseRef: string;
  readonly batchBranch: string;
  readonly git: (args: readonly string[], cwd: string) => GitResult;
  /** 在批次 worktree 现在检出的代码上跑一轮门槛；`label` 说明这轮是干什么的，也用来给输出文件起名。 */
  readonly runGate: (label: string) => Promise<GateOutcome>;
  /** 分支约定（分支名、提交信息、vendor 记录、改动范围）的问题；没有问题回空数组。 */
  readonly checkBranch: (branch: string, base: string) => readonly string[];
  /** 这棵树有没有快检或合并门槛的凭据。 */
  readonly hasReceipt: (tree: string) => boolean;
  readonly log: (line: string) => void;
}

/** 合到批次上的一份。 */
interface MergedEntry {
  readonly branch: string;
  readonly title: string;
  /** 它在批次分支上的合并提交。 */
  readonly commit: string;
}

/** 踢出去的一份，和原因；门槛挂的写明输出存在哪。 */
interface KickedEntry {
  readonly branch: string;
  readonly reason: string;
  readonly logPath?: string;
}

/**
 * 攒批的结果：批次从哪个提交拉的（快进前要核对 alpha 还在这）、合上去的（按顺序）、踢出去的、
 * 批次分支的最新提交（一份都没合上时是 `null`）、偶发的那几轮。
 */
export interface BatchResult {
  readonly base: string;
  readonly merged: readonly MergedEntry[];
  readonly kicked: readonly KickedEntry[];
  readonly tip: string | null;
  readonly flakyRuns: readonly string[];
}

/** 定好标题、可以往批次上合的一份。 */
interface VettedEntry {
  readonly branch: string;
  readonly title: string;
}

const SPEC_DIRECTORY = 'docs/specs/';
const SPEC_FILE = /^docs\/specs\/\d{4}-[^/]+\.md$/u;
const HEADING = /^# (.+)$/mu;

function gitOrThrow(deps: BatchDeps, args: readonly string[], cwd: string): string {
  const result = deps.git(args, cwd);
  if (!result.isOk) {
    throw new Error(`git ${args.join(' ')} 没成：${result.output}`);
  }
  return result.output;
}

// 分支新加的需求文档的标题（`0088 描述`）；没有新加的、或者加了不止一份时为 null
function specHeadingOf(
  deps: BatchDeps,
  entry: { readonly branch: string; readonly base: string },
): string | null {
  const added = gitOrThrow(
    deps,
    [
      'diff',
      '--name-only',
      '--diff-filter=A',
      `${entry.base}...${entry.branch}`,
      '--',
      SPEC_DIRECTORY,
    ],
    deps.repo,
  )
    .split('\n')
    .filter((path) => SPEC_FILE.test(path));
  const [only] = added;
  if (added.length !== 1 || only === undefined) {
    return null;
  }
  const text = gitOrThrow(deps, ['show', `${entry.branch}:${only}`], deps.repo);
  return HEADING.exec(text)?.[1] ?? null;
}

function firstSubjectOf(
  deps: BatchDeps,
  entry: { readonly branch: string; readonly base: string },
): string | null {
  const subjects = gitOrThrow(
    deps,
    ['log', '--reverse', '--no-merges', '--format=%s', `${entry.base}..${entry.branch}`],
    deps.repo,
  );
  return subjects.split('\n').find((subject) => subject !== '') ?? null;
}

// 合上去之前逐个查：分支在不在、分支约定、凭据、合并标题；不行的踢出去、写明原因
function vetEntry(deps: BatchDeps, entry: BatchEntry, base: string): VettedEntry | KickedEntry {
  const { branch } = entry;
  const tree = deps.git(['rev-parse', '--verify', '--quiet', `${branch}^{tree}`], deps.repo);
  if (!tree.isOk) {
    return { branch, reason: '找不到这个分支' };
  }
  if (!deps.hasReceipt(tree.output)) {
    return {
      branch,
      reason: '分支最新提交的代码没跑过快检（pnpm check:quick）或合并门槛，或者跑完又改过',
    };
  }
  const problems = deps.checkBranch(branch, base);
  if (problems.length > 0) {
    return { branch, reason: `分支约定没过：${problems.join('；')}` };
  }
  try {
    const sources = { branch, base };
    const title = mergeTitleOf({
      branch,
      override: entry.title,
      specHeading: specHeadingOf(deps, sources),
      firstSubject: firstSubjectOf(deps, sources),
    });
    if (!isValidSubject(title)) {
      return { branch, reason: `合并标题不合规范（<类型>: <描述>）：${title}` };
    }
    return { branch, title };
  } catch (error) {
    return { branch, reason: error instanceof Error ? error.message : String(error) };
  }
}

function isKicked(entry: VettedEntry | KickedEntry): entry is KickedEntry {
  return 'reason' in entry;
}

/** 在批次 worktree 里从 `from` 重建批次分支，把这几份按顺序合上去；冲突的踢出去。 */
function mergeOnto(
  deps: BatchDeps,
  from: string,
  entries: readonly VettedEntry[],
): { readonly merged: MergedEntry[]; readonly kicked: KickedEntry[] } {
  const { worktree } = deps;
  gitOrThrow(deps, ['checkout', '-q', '-B', deps.batchBranch, from], worktree);
  const merged: MergedEntry[] = [];
  const kicked: KickedEntry[] = [];
  for (const { branch, title } of entries) {
    const result = deps.git(['merge', '-q', '--no-ff', '-m', title, branch], worktree);
    if (!result.isOk) {
      deps.git(['merge', '--abort'], worktree);
      kicked.push({
        branch,
        reason: `跟 alpha 或者排在前面的分支冲突，要先把最新的 alpha 合进来解决：${result.output}`,
      });
      continue;
    }
    merged.push({ branch, title, commit: gitOrThrow(deps, ['rev-parse', 'HEAD'], worktree) });
  }
  return { merged, kicked };
}

/** 跑一轮门槛；挂了在同一棵树上再跑一次，再跑过了算偶发。 */
async function gateTwice(
  deps: BatchDeps,
  label: string,
  flakyRuns: string[],
): Promise<GateOutcome> {
  const first = await deps.runGate(label);
  if (first.isPassed) {
    return first;
  }
  const second = await deps.runGate(`${label}（再跑一次）`);
  if (second.isPassed) {
    flakyRuns.push(label);
    deps.log(`「${label}」第一轮挂、再跑一次过了，算偶发；输出在 ${first.logPath}`);
  }
  return second;
}

/** 门槛挂了：按「前 k 份」对半找第一个让门槛挂的，回它在 `chain` 里的下标，和那轮门槛的输出。 */
async function findCulprit(
  deps: BatchDeps,
  chain: readonly MergedEntry[],
  flakyRuns: string[],
): Promise<{ readonly index: number; readonly logPath: string }> {
  const logs = new Map<number, string>();
  const count = await findFirstFailing(chain.length, async (prefix) => {
    const commit = chain[prefix - 1]?.commit ?? '';
    gitOrThrow(deps, ['checkout', '-q', '--detach', commit], deps.worktree);
    const outcome = await gateTwice(deps, `找原因-前 ${String(prefix)} 份`, flakyRuns);
    logs.set(prefix, outcome.logPath);
    return !outcome.isPassed;
  });
  return { index: count - 1, logPath: logs.get(count) ?? '' };
}

/** 攒批进行到哪：已经过门槛的前几份、还要合上去的、从哪个提交接着合、踢出去的、偶发的。 */
interface BatchProgress {
  readonly base: string;
  kept: readonly MergedEntry[];
  pending: readonly VettedEntry[];
  from: string;
  readonly kicked: KickedEntry[];
  readonly flakyRuns: string[];
  /** 已经跑了几轮门槛；每轮的名字不同，输出文件才不会互相盖掉。 */
  rounds: number;
}

function resultOf(progress: BatchProgress, merged: readonly MergedEntry[]): BatchResult {
  const { base, kicked, flakyRuns } = progress;
  return { base, merged, kicked, tip: merged.at(-1)?.commit ?? null, flakyRuns };
}

/** 一轮：把还没合的合上去、跑门槛；过了回结果，挂了找出是哪份、踢掉、记下从哪接着合，回 `undefined`。 */
async function gateRound(
  deps: BatchDeps,
  progress: BatchProgress,
): Promise<BatchResult | undefined> {
  const round = mergeOnto(deps, progress.from, progress.pending);
  progress.kicked.push(...round.kicked);
  const chain = [...progress.kept, ...round.merged];
  if (chain.length === 0) {
    return resultOf(progress, []);
  }
  progress.rounds += 1;
  const label = progress.rounds === 1 ? '批次' : `批次-第 ${String(progress.rounds)} 轮`;
  const outcome = await gateTwice(deps, label, progress.flakyRuns);
  if (outcome.isPassed) {
    return resultOf(progress, chain);
  }
  const culprit = await findCulprit(deps, chain, progress.flakyRuns);
  const blamed = chain[culprit.index];
  progress.kicked.push({
    branch: blamed?.branch ?? '',
    reason: '门槛挂在这一份上',
    logPath: culprit.logPath,
  });
  progress.kept = chain.slice(0, culprit.index);
  progress.from = progress.kept.at(-1)?.commit ?? progress.base;
  progress.pending = chain.slice(culprit.index + 1).map(({ branch, title }) => ({ branch, title }));
  return undefined;
}

function isVetted(entry: VettedEntry | KickedEntry): entry is VettedEntry {
  return !isKicked(entry);
}

/**
 * 攒一批：逐个查、按顺序合到批次分支上、跑门槛；挂了找出是哪份踢掉、其余重来，直到过了或者没有可合的。
 * 只动批次 worktree 和批次分支，不动 `alpha`（合进去用 {@link landBatch}）。
 */
export async function runBatch(
  entries: readonly BatchEntry[],
  deps: BatchDeps,
): Promise<BatchResult> {
  const base = gitOrThrow(deps, ['rev-parse', deps.baseRef], deps.repo);
  const checked = entries.map((entry) => vetEntry(deps, entry, base));
  const progress: BatchProgress = {
    base,
    kept: [],
    pending: checked.filter(isVetted),
    from: base,
    kicked: checked.filter(isKicked),
    flakyRuns: [],
    rounds: 0,
  };
  while (progress.pending.length > 0) {
    const result = await gateRound(deps, progress);
    if (result !== undefined) {
      return result;
    }
  }
  return resultOf(progress, progress.kept);
}

/** 能不能快进：主检出在 alpha、没有没提交的改动、alpha 没在攒批期间动过。不能时回原因。 */
function landingProblem(deps: BatchDeps, base: string): string | undefined {
  const branch = gitOrThrow(deps, ['branch', '--show-current'], deps.repo);
  if (branch !== 'alpha') {
    return `主检出现在在 ${branch === '' ? '分离的提交' : branch} 上，不在 alpha`;
  }
  if (gitOrThrow(deps, ['status', '--porcelain'], deps.repo) !== '') {
    return '主检出有没提交的改动';
  }
  const local = gitOrThrow(deps, ['rev-parse', 'alpha'], deps.repo);
  const current = gitOrThrow(deps, ['rev-parse', deps.baseRef], deps.repo);
  const isMoved = local !== base || current !== base;
  return isMoved ? 'alpha 在攒批期间动过，要在新的 alpha 上重新攒' : undefined;
}

/**
 * 把主检出的 `alpha` 快进到批次分支：批次上已经是每份一个 --no-ff 合并提交，快进以后 `alpha` 的第一父链跟一份份单合一样；
 * 门槛在这棵树上跑过了。不能快进时不动、回原因。推送、合并后检查由调用方接着做。
 */
export function landBatch(
  batch: { readonly tip: string; readonly base: string },
  deps: BatchDeps,
): { readonly isLanded: true } | { readonly isLanded: false; readonly reason: string } {
  const problem = landingProblem(deps, batch.base);
  if (problem !== undefined) {
    return { isLanded: false, reason: problem };
  }
  gitOrThrow(deps, ['merge', '-q', '--ff-only', batch.tip], deps.repo);
  return { isLanded: true };
}

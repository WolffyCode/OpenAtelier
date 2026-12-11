/**
 * 一条命令跑完门禁：静态检查并行跑，全部跑完再统一报告，一次看到所有问题。
 *
 * - 不带参数：只跑静态检查。
 * - `--quick`：快检——静态检查加单测（不带覆盖率），要号、攒批之前在自己的 worktree 跑（需求 0096）。全过记一张快检凭据，
 *   攒批命令（scripts/merge-batch.ts）只收分支最新代码有凭据的。
 * - `--merge`：合并门槛——静态检查、单测和覆盖率、Chromium 端到端；改动碰到引擎这一套测试要测的东西时
 *   （scripts/lib/engine-contract.ts），再加上引擎契约测试和对话主链路验收（需求 0017、0021）。全过就记一张凭据
 *   （scripts/lib/check-receipt.ts）；合并钩子发现合并结果的代码跟凭据里那棵树一模一样，就直接放行不再重跑。
 * - `--all`：上面这些（引擎契约测试和主链路验收每次都跑）再加（只在 macOS 上）Mac 客户端测试，合到 beta 之前跑。
 * - `--after-merge`：只跑移出合并门槛的 Mac 客户端测试，合进 alpha 之后由
 *   `pnpm check:after-merge`（scripts/run-after-merge.ts）在单独的 worktree 里调起，结果写进文件，用 `pnpm check:last` 看
 *   （scripts/lib/after-merge.ts）。这棵树的门槛是按改动挑着跑的（或者找不到凭据），
 *   再把门槛里没跑全的几项补跑全量。
 * - 快检和合并门槛按改动挑测试（需求 0098，scripts/lib/affected.ts）：只改了插件、文档、个别测试时，格式、lint、单测、
 *   端到端只跑受影响的那部分；改到大家都依赖的东西就跑全量。`--full` 强制跑全量。
 * - 改动跟哪个分支比自动取（alpha 或从中拉出来的集成分支，scripts/lib/git.ts 的 comparisonBranch）；`--base <分支>`
 *   手动指定，挑测试和分支约定都用它（需求 0236）。
 *
 * 性能用例（画布帧率、host 的性能基准）不在这里：它们要独占机器，合到 beta 之前用 `pnpm test:perf` 单独跑。
 * 整趟（静态检查和测试）先拿到机器级的锁（scripts/lib/machine-lock.ts），别的 worktree 正在跑门禁或全量测试时排队：
 * 静态检查一起跑也能占满几个核，跟别人的测试叠在一起就把整机打满（需求 0156）。
 */
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { describeSelection, selectTests, type TestSelection } from './lib/affected.ts';
import { writeAfterMergeResult } from './lib/after-merge.ts';
import { describeReceipt, readReceipt, worktreeTree, writeReceipt } from './lib/check-receipt.ts';
import { branchTouchesEngineSuite } from './lib/engine-contract.ts';
import {
  afterMergeGatesFor,
  DESKTOP_GATE,
  staticGatesFor,
  testGatesFor,
  type Gate,
  type GateMode,
} from './lib/gate-plan.ts';
import { BASE_OVERRIDE_ENV, changeBase, listChangesSince } from './lib/git.ts';
import { environmentWithout, GIT_LOCATION_VARIABLES } from './lib/git-environment.ts';
import { describeQueue, holdMachineLock } from './lib/machine-lock.ts';
import { readWorkspacePackages } from './lib/workspace.ts';

interface GateResult {
  readonly gate: Gate;
  readonly isPassed: boolean;
  readonly output: string;
}

/** 合并门槛、快检各记各的凭据，按名字区分；快检能沿用合并门槛的（合并门槛查得比快检多）。 */
const MERGE_SCOPE = 'merge';
const QUICK_SCOPE = 'quick';
const SHORT_TREE = 8;

// 合并钩子里 Git 带着仓库位置（GIT_DIR、GIT_INDEX_FILE），各项检查和测试都从这里起，在这一处拿掉：测试在临时仓库里
// 起 git 时就改不到真实仓库（2026-12-10 出过事），检查自己要用的 git 照工作目录找到的还是同一个仓库、同一份索引
const GATE_ENVIRONMENT = environmentWithout(GIT_LOCATION_VARIABLES);

function runGate(gate: Gate): Promise<GateResult> {
  return new Promise((resolve) => {
    const child = spawn('pnpm', gate.command, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: GATE_ENVIRONMENT,
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('close', (exitCode) => {
      resolve({ gate, isPassed: exitCode === 0, output: Buffer.concat(chunks).toString('utf8') });
    });
  });
}

async function runSequentially(gates: readonly Gate[]): Promise<GateResult[]> {
  const results: GateResult[] = [];
  for (const gate of gates) {
    results.push(await runGate(gate));
  }
  return results;
}

// 门禁一台机器同一时间只跑一套：别的 worktree 正在跑就排队等
async function runHoldingMachineLock<Result>(
  label: string,
  work: () => Promise<Result>,
): Promise<Result> {
  const release = await holdMachineLock({
    label,
    onWait: (queue) => console.log(describeQueue(queue)),
  });
  try {
    return await work();
  } finally {
    release();
  }
}

function report(results: readonly GateResult[]): boolean {
  const failures = results.filter((result) => !result.isPassed);
  for (const failure of failures) {
    console.error(
      `\n──── ${failure.gate.name}（pnpm ${failure.gate.command.join(' ')}）没通过 ────\n${failure.output}`,
    );
  }
  console.log('');
  for (const result of results) {
    console.log(`${result.isPassed ? '通过' : '失败'}  ${result.gate.name}`);
  }
  return failures.length === 0;
}

/** Mac 客户端测试只在 macOS 上跑。 */
function onThisMachine(gates: readonly Gate[]): Gate[] {
  return gates.filter((gate) => process.platform === 'darwin' || gate !== DESKTOP_GATE);
}

/** 合进 alpha 之后跑移出门槛的几项；门槛是挑着跑的再补跑全量。结果写进文件给 `pnpm check:last` 看。 */
async function runAfterMerge(): Promise<boolean> {
  const receipt = readReceipt({ tree: worktreeTree(), scope: MERGE_SCOPE });
  const isGateFull = receipt?.isFull === true;
  if (!isGateFull) {
    console.log(
      '这棵树的合并门槛是按改动挑着跑的（或者找不到凭据），补跑全量的格式、lint、单测和覆盖率、Chromium 端到端。',
    );
  }
  const results = await runHoldingMachineLock('pnpm check:after-merge', () =>
    runSequentially(onThisMachine(afterMergeGatesFor({ isGateFull }))),
  );
  const isPassed = report(results);
  const path = writeAfterMergeResult({
    isPassed,
    branch: values.branch,
    gates: results.map((result) => ({ name: result.gate.name, isPassed: result.isPassed })),
    output: results
      .filter((result) => !result.isPassed)
      .map((result) => `──── ${result.gate.name} ────\n${result.output}`)
      .join('\n'),
  });
  console.log(`\n结果写在 ${path}，用 pnpm check:last 看。`);
  return isPassed;
}

const { values } = parseArgs({
  options: {
    all: { type: 'boolean', default: false },
    merge: { type: 'boolean', default: false },
    quick: { type: 'boolean', default: false },
    full: { type: 'boolean', default: false },
    'after-merge': { type: 'boolean', default: false },
    // 合并后检查：被检查的提交是哪个分支上的（scripts/run-after-merge.ts 传进来）
    branch: { type: 'string', default: '' },
    base: { type: 'string' },
  },
});
// 放进环境变量：挑测试在本进程里读，分支约定那一项是子进程，也读到同一个
if (values.base !== undefined) {
  process.env[BASE_OVERRIDE_ENV] = values.base;
}

if (values['after-merge']) {
  process.exit((await runAfterMerge()) ? 0 : 1);
}

function modeKindOf(options: typeof values): GateMode['kind'] {
  if (options.all) {
    return 'all';
  }
  if (options.merge) {
    return 'merge';
  }
  return options.quick ? 'quick' : 'static';
}

/** 这一趟记哪一种凭据：合并门槛和 check:all 记合并门槛的，快检记快检的，只跑静态检查的不记。 */
function receiptScopeOf(kind: GateMode['kind']): string | undefined {
  if (kind === 'merge' || kind === 'all') {
    return MERGE_SCOPE;
  }
  return kind === 'quick' ? QUICK_SCOPE : undefined;
}

/** 照改动挑这一趟跑什么；check:all 和 --full 一直全量。 */
function selectionOf(kind: GateMode['kind'], base: string): TestSelection {
  if (kind === 'all') {
    return { isFull: true, reason: 'check:all 一直跑全量' };
  }
  if (values.full) {
    return { isFull: true, reason: '加了 --full' };
  }
  return selectTests(listChangesSince(base), readWorkspacePackages(process.cwd()));
}

/** 改动从哪个提交算起；比较基准不对时报那句人话退出，不打 git 的原始栈。 */
function changeBaseOrExit(): string {
  try {
    return changeBase();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return process.exit(1);
  }
}

// 刚跑过、代码一模一样、跟同一个提交比：直接放行，不重跑。快检也认合并门槛的凭据；要全量的不认挑着跑的凭据
function reusableReceipt(tree: string, kind: GateMode['kind'], base: string) {
  const scope = receiptScopeOf(kind);
  if (scope === undefined || kind === 'all') {
    return undefined;
  }
  const own = readReceipt({ tree, scope, base });
  const receipt =
    own ?? (scope === QUICK_SCOPE ? readReceipt({ tree, scope: MERGE_SCOPE, base }) : undefined);
  const isEnough = receipt?.isFull === true || !values.full;
  return isEnough ? receipt : undefined;
}

const LOCK_LABELS: Readonly<Record<GateMode['kind'], string>> = {
  static: 'pnpm check',
  quick: 'pnpm check:quick',
  merge: 'pnpm check:merge',
  all: 'pnpm check:all',
};

/** 全过了就给跑之前那棵树记一张凭据；跑的中途树被改过就对不上，不记，下次照常跑。 */
function rememberPassed(
  run: { readonly tree: string; readonly base: string },
  kind: GateMode['kind'],
  selection: TestSelection,
): void {
  const { tree, base } = run;
  const scope = receiptScopeOf(kind);
  if (scope === undefined || tree !== worktreeTree()) {
    return;
  }
  writeReceipt({ scope, isFull: selection.isFull, base });
  const scopeName = scope === QUICK_SCOPE ? '快检' : '合并门槛';
  const fullness = selection.isFull ? '全量' : '按改动挑着跑';
  console.log(
    `\n记下这次结果：代码没变的话直接放行（${scopeName}，${fullness}，树 ${tree.slice(0, SHORT_TREE)}）。`,
  );
}

/**
 * 拿到机器锁以后跑这一趟，回全过没有。树、凭据、挑哪些测试都在这时才算：排队期间树可能被改过，
 * 前面那一趟也可能刚给这棵树记了凭据。
 */
async function runGatesOnCurrentTree(kind: GateMode['kind']): Promise<boolean> {
  const tree = worktreeTree();
  const base = changeBaseOrExit();
  const reused = reusableReceipt(tree, kind, base);
  if (reused !== undefined) {
    console.log(describeReceipt(reused));
    return true;
  }
  const selection = selectionOf(kind, base);
  console.log(`${describeSelection(selection, { hasE2e: kind === 'merge' })}\n`);
  const mode: GateMode = { kind, hasEngineChanges: kind === 'merge' && branchTouchesEngineSuite() };
  // 静态检查之间互不相干，一起跑；测试一套一套跑
  const staticResults = await Promise.all(staticGatesFor(selection).map(runGate));
  const testResults = await runSequentially(onThisMachine(testGatesFor(mode, selection)));
  const isAllPassed = report([...staticResults, ...testResults]);
  if (isAllPassed) {
    rememberPassed({ tree, base }, kind, selection);
  }
  return isAllPassed;
}

const kind = modeKindOf(values);
// 排队之前先看一次：刚跑过、代码一模一样的不用排队
const reusedBeforeQueue = reusableReceipt(worktreeTree(), kind, changeBaseOrExit());
if (reusedBeforeQueue !== undefined) {
  console.log(describeReceipt(reusedBeforeQueue));
  process.exit(0);
}
const isAllPassed = await runHoldingMachineLock(LOCK_LABELS[kind], () =>
  runGatesOnCurrentTree(kind),
);
process.exit(isAllPassed ? 0 : 1);

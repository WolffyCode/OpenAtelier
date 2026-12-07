/**
 * 一条命令跑完门禁：静态检查并行跑，全部跑完再统一报告，一次看到所有问题。
 *
 * - 不带参数：只跑静态检查。
 * - `--quick`：快检——静态检查加单测（不带覆盖率），要号、攒批之前在自己的 worktree 跑（需求 0096）。全过记一张快检凭据，
 *   攒批命令（scripts/merge-batch.ts）只收分支最新代码有凭据的。
 * - `--merge`：合并门槛——静态检查、单测和覆盖率、Chromium 端到端；改动碰到引擎这一套测试要测的东西时
 *   （scripts/lib/engine-contract.ts），再加上引擎契约测试和对话主链路验收（需求 0017、0021）。全过就记一张凭据
 *   （scripts/lib/check-receipt.ts）；合并钩子发现合并结果的代码跟凭据里那棵树一模一样，就直接放行不再重跑。
 * - `--all`：上面这些（引擎契约测试和主链路验收每次都跑）再加 WebKit 端到端和（只在 macOS 上）Mac 客户端测试，合到 beta 之前跑。
 * - `--after-merge`：只跑移出合并门槛的那几项（WebKit 单测和端到端、Mac 客户端），合进 alpha 之后在后台跑，
 *   结果写进文件，用 `pnpm check:last` 看（scripts/lib/after-merge.ts）。
 *
 * 性能用例（画布帧率、host 的性能基准）不在这里：它们要独占机器，合到 beta 之前用 `pnpm test:perf` 单独跑。
 * 跑测试这一段要先拿到机器级的锁（scripts/lib/machine-lock.ts），别的 worktree 正在跑全量测试时排队。
 */
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { writeAfterMergeResult } from './lib/after-merge.ts';
import { describeReceipt, readReceipt, worktreeTree, writeReceipt } from './lib/check-receipt.ts';
import { branchTouchesEngineSuite } from './lib/engine-contract.ts';
import { describeHolder, holdMachineLock } from './lib/machine-lock.ts';

interface Gate {
  readonly name: string;
  readonly script: string;
}

interface GateResult {
  readonly gate: Gate;
  readonly isPassed: boolean;
  readonly output: string;
}

const STATIC_GATES: readonly Gate[] = [
  { name: '格式', script: 'format:check' },
  { name: 'lint', script: 'lint' },
  { name: '类型', script: 'typecheck' },
  { name: '依赖边界', script: 'check:deps' },
  { name: '没人用的代码和依赖', script: 'check:unused' },
  { name: '重复代码', script: 'check:duplication' },
  { name: '本机路径', script: 'check:hygiene' },
  { name: '引擎名', script: 'check:engine-name' },
  { name: '密钥', script: 'check:secrets' },
  { name: '分支约定', script: 'check:branch' },
];
/** 快检里的测试：单测，不带覆盖率（需求 0096）。 */
const QUICK_TEST_GATES: readonly Gate[] = [{ name: '单测', script: 'test:unit' }];
/** 合并门槛里的测试：快，而且挂了基本都是真问题。 */
const MERGE_TEST_GATES: readonly Gate[] = [
  { name: '单测和覆盖率', script: 'test:coverage' },
  { name: 'Chromium 端到端', script: 'test:e2e:chromium' },
];
/** 真实引擎加真实 CLI，要一两分钟：合并门槛只在改动碰到引擎时带上，check:all 每次都跑。 */
const ENGINE_SUITE_GATE: Gate = { name: '引擎契约和主链路验收', script: 'check:engine' };
/** 移出合并门槛、合进 alpha 之后再跑的：慢，而且 WebKit 偶发停摆要靠重跑兜（docs/testing.md）。
 * WebKit 单测也在这里：v8 覆盖率只能从 Chromium 里收，带 `--coverage` 的那一轮不能带 WebKit 项目。 */
const AFTER_MERGE_GATES: readonly Gate[] = [
  { name: 'WebKit 单测', script: 'test:webkit' },
  { name: 'WebKit 端到端', script: 'test:e2e:webkit' },
  { name: 'Mac 客户端', script: 'test:desktop' },
];

/** 合并门槛、快检各记各的凭据，按名字区分；快检能沿用合并门槛的（合并门槛查得比快检多）。 */
const MERGE_SCOPE = 'merge';
const QUICK_SCOPE = 'quick';
const SHORT_TREE = 8;

function runGate(gate: Gate): Promise<GateResult> {
  return new Promise((resolve) => {
    const child = spawn('pnpm', ['run', '--silent', gate.script], {
      stdio: ['ignore', 'pipe', 'pipe'],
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

// 单测、端到端、Mac 客户端测试一台机器同一时间只跑一套：别的 worktree 正在跑就排队等
async function runHoldingMachineLock(gates: readonly Gate[], label: string): Promise<GateResult[]> {
  if (gates.length === 0) {
    return [];
  }
  const release = await holdMachineLock({
    label,
    onWait: (holder) => console.log(describeHolder(holder)),
  });
  try {
    return await runSequentially(gates);
  } finally {
    release();
  }
}

function report(results: readonly GateResult[]): boolean {
  const failures = results.filter((result) => !result.isPassed);
  for (const failure of failures) {
    console.error(
      `\n──── ${failure.gate.name}（pnpm ${failure.gate.script}）没通过 ────\n${failure.output}`,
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
  return gates.filter((gate) => process.platform === 'darwin' || gate.script !== 'test:desktop');
}

/** 这一趟要跑哪几项测试。 */
function testGatesFor(scope: {
  readonly isMerge: boolean;
  readonly isAll: boolean;
  readonly isQuick: boolean;
}): Gate[] {
  if (scope.isAll) {
    return [...MERGE_TEST_GATES, ENGINE_SUITE_GATE, ...onThisMachine(AFTER_MERGE_GATES)];
  }
  if (scope.isQuick) {
    return [...QUICK_TEST_GATES];
  }
  if (!scope.isMerge) {
    return [];
  }
  return branchTouchesEngineSuite()
    ? [...MERGE_TEST_GATES, ENGINE_SUITE_GATE]
    : [...MERGE_TEST_GATES];
}

/** 合进 alpha 之后单独跑那两项，结果写进文件给 `pnpm check:last` 看。 */
async function runAfterMerge(): Promise<boolean> {
  const results = await runHoldingMachineLock(
    onThisMachine(AFTER_MERGE_GATES),
    'pnpm check:after-merge',
  );
  const isPassed = report(results);
  const path = writeAfterMergeResult({
    isPassed,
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
    'after-merge': { type: 'boolean', default: false },
  },
});

if (values['after-merge']) {
  process.exit((await runAfterMerge()) ? 0 : 1);
}

/** 这一趟记哪一种凭据：合并门槛和 check:all 记合并门槛的，快检记快检的，只跑静态检查的不记。 */
function receiptScopeOf(options: typeof values): string | undefined {
  if (options.merge || options.all) {
    return MERGE_SCOPE;
  }
  return options.quick ? QUICK_SCOPE : undefined;
}

// 刚跑过、代码一模一样：直接放行，不重跑。快检也认合并门槛的凭据
function reusableReceipt(tree: string, scope: string | undefined) {
  if (scope === undefined || values.all) {
    return undefined;
  }
  const own = readReceipt({ tree, scope });
  return own ?? (scope === QUICK_SCOPE ? readReceipt({ tree, scope: MERGE_SCOPE }) : undefined);
}

function lockLabelOf(options: typeof values): string {
  if (options.all) {
    return 'pnpm check:all';
  }
  return options.quick ? 'pnpm check:quick' : 'pnpm check:merge';
}

const tree = worktreeTree();
const scope = receiptScopeOf(values);
const reused = reusableReceipt(tree, scope);
if (reused !== undefined) {
  console.log(describeReceipt(reused));
  process.exit(0);
}

const staticResults = await Promise.all(STATIC_GATES.map(runGate));
const testResults = await runHoldingMachineLock(
  testGatesFor({ isMerge: values.merge, isAll: values.all, isQuick: values.quick }),
  lockLabelOf(values),
);
const isAllPassed = report([...staticResults, ...testResults]);
// 跑的中途树可能被改过，所以按跑之前那棵记；对不上就不记，下次照常跑
if (isAllPassed && scope !== undefined && tree === worktreeTree()) {
  writeReceipt(scope);
  console.log(
    `\n记下这次结果：代码没变的话直接放行（${scope === QUICK_SCOPE ? '快检' : '合并门槛'}，树 ${tree.slice(0, SHORT_TREE)}）。`,
  );
}
process.exit(isAllPassed ? 0 : 1);

/**
 * 一条命令跑完门禁：静态检查并行跑，全部跑完再统一报告，一次看到所有问题。
 * `--all` 再接着依次跑单测（带覆盖率）、浏览器端到端测试，以及（只在 macOS 上）Mac 客户端测试。
 * 量帧率的性能用例不在这里：它要独占机器，合到 beta 之前用 `pnpm test:perf` 单独跑。
 * 跑测试这一段要先拿到机器级的锁（scripts/lib/machine-lock.ts），别的 worktree 正在跑全量测试时排队。
 */
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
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
  { name: '密钥', script: 'check:secrets' },
  { name: '分支约定', script: 'check:branch' },
];
const TEST_GATES: readonly Gate[] = [
  { name: '单测和覆盖率', script: 'test:coverage' },
  { name: '浏览器端到端', script: 'test:e2e' },
];
const DESKTOP_GATE: Gate = { name: 'Mac 客户端', script: 'test:desktop' };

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
async function runHoldingMachineLock(gates: readonly Gate[]): Promise<GateResult[]> {
  const release = await holdMachineLock({
    label: 'pnpm check:all',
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

const { values } = parseArgs({ options: { all: { type: 'boolean', default: false } } });
const staticResults = await Promise.all(STATIC_GATES.map(runGate));
const testGates = process.platform === 'darwin' ? [...TEST_GATES, DESKTOP_GATE] : TEST_GATES;
const testResults = values.all ? await runHoldingMachineLock(testGates) : [];
const isAllPassed = report([...staticResults, ...testResults]);
process.exit(isAllPassed ? 0 : 1);

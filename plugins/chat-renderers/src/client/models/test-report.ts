/** 一条没过的用例；认不出来的部分为 `null`。 */
export interface TestFailure {
  readonly name: string;
  /** 出错的位置，`文件:行`。 */
  readonly location: string | null;
  readonly expected: string | null;
  readonly received: string | null;
}

/** 从命令输出里认出来的测试结果。 */
export interface TestReport {
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  /** 用时，测试工具自己写的原文；没写为 `null`。 */
  readonly duration: string | null;
  readonly failures: readonly TestFailure[];
}

type Counts = Pick<TestReport, 'passed' | 'failed' | 'skipped' | 'duration'>;

/** 一种测试工具：怎么认总数，一条没过的从哪行开始。 */
interface TestTool {
  readonly countsOf: (output: string) => Counts | null;
  readonly failureName: RegExp;
}

// vitest：`Tests  1 failed | 37 passed (38)`；jest：`Tests:  1 failed, 37 passed, 38 total`
const VITEST_TOTAL = /^\s*Tests\s{2,}(?<counts>(?:\d+ \w+(?: \| )?)+) \(\d+\)$/mu;
const VITEST_DURATION = /^\s*Duration\s+(?<duration>[\d.]+\s?\w+)/mu;
const JEST_TOTAL = /^Tests:\s+(?<counts>.*\d+ total)$/mu;
const JEST_DURATION = /^Time:\s+(?<duration>[\d.]+ \w+)/mu;
// pytest：`==== 1 failed, 37 passed in 4.10s ====`，`-q` 时没有两边的等号
const PYTEST_TOTAL = /^(?:=+ )?(?<counts>(?:\d+ [a-z]+(?:, )?)+) in (?<duration>[\d.]+s)\b.*$/mu;
// Playwright：每种结果各一行，`  37 passed (4.1s)`
const PLAYWRIGHT_LINE =
  /^ {2}(?<count>\d+) (?<kind>passed|failed|flaky|skipped|did not run)(?: \((?<duration>[^)]+)\))?$/gmu;
const GO_RESULT = /^\s*--- (?<kind>PASS|FAIL|SKIP): /gmu;

const EXPECTED = /^\s*(?:Expected|expected)(?:\s\w+)*:\s+(?<value>.+)$/mu;
const RECEIVED = /^\s*(?:Received|received|actual)(?:\s\w+)*:\s+(?<value>.+)$/mu;
// vitest 的对比：「- Expected」「+ Received」两行说明之后才是真的差别
const DIFF_LEGEND = /^\s*- Expected.*\n\s*\+ Received.*\n/mu;
const PYTHON_ASSERT = /^E\s+(?:AssertionError: )?assert (?<received>.+?) == (?<expected>.+)$/mu;
const LOCATION =
  /(?:^|[\s(❯])(?<location>(?:[A-Za-z]:)?[\w@./\\-]+\.(?:[cm]?[jt]sx?|py|go|vue|svelte):\d+)(?::\d+)?/mu;

function countIn(counts: string, kinds: readonly string[]): number {
  return kinds.reduce((total, kind) => {
    const found = new RegExp(`(\\d+) ${kind}\\b`, 'u').exec(counts);
    return total + Number(found?.[1] ?? 0);
  }, 0);
}

function countsFrom(counts: string, duration: string | undefined): Counts {
  return {
    passed: countIn(counts, ['passed', 'xpassed']),
    failed: countIn(counts, ['failed', 'errors?']),
    skipped: countIn(counts, ['skipped', 'todo', 'xfailed', 'deselected']),
    duration: duration ?? null,
  };
}

function totalLine(total: RegExp, duration: RegExp): TestTool['countsOf'] {
  return (output) => {
    const counts = total.exec(output)?.groups?.['counts'];
    return counts === undefined
      ? null
      : countsFrom(counts, duration.exec(output)?.groups?.['duration']);
  };
}

function pytestCounts(output: string): Counts | null {
  const groups = PYTEST_TOTAL.exec(output)?.groups;
  return groups === undefined ? null : countsFrom(groups['counts'] ?? '', groups['duration']);
}

function playwrightCounts(output: string): Counts | null {
  const lines = [...output.matchAll(PLAYWRIGHT_LINE)];
  if (lines.length === 0) {
    return null;
  }
  const countOf = (...kinds: readonly string[]) =>
    lines
      .filter((line) => kinds.includes(line.groups?.['kind'] ?? ''))
      .reduce((total, line) => total + Number(line.groups?.['count']), 0);
  const duration = lines.find((line) => line.groups?.['duration'] !== undefined);
  return {
    // 重试以后过了的也算过
    passed: countOf('passed', 'flaky'),
    failed: countOf('failed'),
    skipped: countOf('skipped', 'did not run'),
    duration: duration?.groups?.['duration'] ?? null,
  };
}

function goCounts(output: string): Counts | null {
  const kinds = [...output.matchAll(GO_RESULT)].map((match) => match.groups?.['kind']);
  if (kinds.length === 0) {
    return null;
  }
  const countOf = (wanted: string) => kinds.filter((kind) => kind === wanted).length;
  return {
    passed: countOf('PASS'),
    failed: countOf('FAIL'),
    skipped: countOf('SKIP'),
    duration: null,
  };
}

const TOOLS: readonly TestTool[] = [
  {
    countsOf: totalLine(VITEST_TOTAL, VITEST_DURATION),
    failureName: /^\s*FAIL\s+(?:\|[^|]+\|\s+)?(?<name>.+? > .+)$/gmu,
  },
  { countsOf: totalLine(JEST_TOTAL, JEST_DURATION), failureName: /^\s*● (?<name>.+ › .+|.+)$/gmu },
  { countsOf: pytestCounts, failureName: /^_{3,} (?<name>.+?) _{3,}$/gmu },
  { countsOf: playwrightCounts, failureName: /^ {2}\d+\) (?<name>.+?)[ ─]*$/gmu },
  { countsOf: goCounts, failureName: /^\s*--- FAIL: (?<name>\S+)/gmu },
];

// vitest 只有一行差别时，`- 想要`、`+ 实际` 各一行；多行的不硬凑
function diffValuesOf(block: string): Pick<TestFailure, 'expected' | 'received'> | null {
  const legend = DIFF_LEGEND.exec(block);
  if (legend === null) {
    return null;
  }
  const lines = block.slice(legend.index + legend[0].length).split('\n');
  const end = lines.findIndex((line) => /^\s*❯/u.test(line));
  const changed = lines.slice(0, end === -1 ? undefined : end);
  const removed = changed.filter((line) => line.startsWith('- '));
  const added = changed.filter((line) => line.startsWith('+ '));
  if (removed.length !== 1 || added.length !== 1) {
    return null;
  }
  const [expected = '', received = ''] = [...removed, ...added].map((line) => line.slice(1).trim());
  return { expected, received };
}

function capturedIn(block: string, pattern: RegExp, group: string): string | null {
  return pattern.exec(block)?.groups?.[group] ?? null;
}

function valuesOf(block: string): Pick<TestFailure, 'expected' | 'received'> {
  return (
    diffValuesOf(block) ?? {
      expected:
        capturedIn(block, EXPECTED, 'value') ?? capturedIn(block, PYTHON_ASSERT, 'expected'),
      received:
        capturedIn(block, RECEIVED, 'value') ?? capturedIn(block, PYTHON_ASSERT, 'received'),
    }
  );
}

// 每一条没过的：从它的名字到下一条的名字之前，在这一段里找位置和对比；同一条打印两遍的只留第一遍
function failuresOf(output: string, failureName: RegExp): readonly TestFailure[] {
  const starts = [...output.matchAll(failureName)];
  const failures = new Map<string, TestFailure>();
  for (const [index, start] of starts.entries()) {
    const name = start.groups?.['name']?.trim() ?? '';
    if (failures.has(name)) {
      continue;
    }
    const block = output.slice(start.index + start[0].length, starts[index + 1]?.index);
    const location = capturedIn(block, LOCATION, 'location');
    failures.set(name, { name, location, ...valuesOf(block) });
  }
  return [...failures.values()];
}

/** 从命令输出（已经去掉终端控制码）里认测试结果：vitest、jest、pytest、Playwright、`go test -v`；认不出返回 `null`。 */
export function testReportOf(output: string): TestReport | null {
  for (const tool of TOOLS) {
    const counts = tool.countsOf(output);
    if (counts !== null && counts.passed + counts.failed + counts.skipped > 0) {
      const failures = counts.failed === 0 ? [] : failuresOf(output, tool.failureName);
      return { ...counts, failures: failures.slice(0, counts.failed) };
    }
  }
  return null;
}

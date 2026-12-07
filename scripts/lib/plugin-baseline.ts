import type { PluginProblem } from './plugin-source.ts';

export type PluginBaseline = Readonly<Record<string, number>>;

export function readPluginBaseline(text: string): PluginBaseline {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('插件基线必须是「规则|路径 → 正整数」');
  }
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(raw)) {
    if (!key.includes('|') || typeof count !== 'number' || !Number.isInteger(count) || count <= 0) {
      throw new Error(`无效的插件基线：${key}`);
    }
    result[key] = count;
  }
  return result;
}

export function comparePluginBaseline(
  problems: readonly PluginProblem[],
  baseline: PluginBaseline,
) {
  const counts = new Map<string, number>();
  for (const problem of problems) {
    const key = `${problem.rule}|${problem.path}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const lowered: Record<string, number> = {};
  const failures: string[] = [];
  const keys = [...new Set([...Object.keys(baseline), ...counts.keys()])].toSorted();
  for (const key of keys) {
    const actual = counts.get(key) ?? 0;
    const allowed = baseline[key] ?? 0;
    const kept = Math.min(actual, allowed);
    if (kept > 0) {
      lowered[key] = kept;
    }
    if (actual < allowed) {
      failures.push(
        `${key}：从 ${allowed} 降到 ${actual}，运行 pnpm check:plugins --lower-baseline`,
      );
    }
    if (
      actual > allowed &&
      problems.some(
        (problem) => `${problem.rule}|${problem.path}` === key && problem.severity === 'error',
      )
    ) {
      failures.push(`${key}：发现 ${actual} 处，基线只允许 ${allowed} 处`);
    }
  }
  return { failures, lowered };
}

import type { Agent } from '@openatelier/sdk';

/** 上下文用了多少。 */
export interface ContextUsage {
  readonly used: number;
  readonly max: number;
  /** 用掉的比例，0～1。 */
  readonly share: number;
  /** 还早、快满了、马上满。 */
  readonly level: 'calm' | 'filling' | 'full';
}

const FILLING_FROM = 0.7;
const FULL_FROM = 0.9;
const THOUSAND = 1000;
const MILLION = 1_000_000;
// 一万以上不写小数：124k 比 124.3k 好读
const WHOLE_FROM = 10;

/**
 * 上下文用了多少；引擎没报过用量、没说窗口多大、还一点没用时为 `null`：用量是 0 时画出来只是一个空圈，
 * 看不出是什么（需求 0137）。
 */
export function contextUsageOf(agent: Agent | null): ContextUsage | null {
  const used = agent?.usage?.contextWindowUsedTokens ?? 0;
  const max = agent?.usage?.contextWindowMaxTokens ?? 0;
  if (max <= 0 || used <= 0) {
    return null;
  }
  const share = Math.min(1, used / max);
  return { used, max, share, level: levelOf(share) };
}

function levelOf(share: number): ContextUsage['level'] {
  if (share >= FULL_FROM) {
    return 'full';
  }
  return share >= FILLING_FROM ? 'filling' : 'calm';
}

function scaled(tokens: number, unit: number, suffix: string): string {
  const amount = tokens / unit;
  const isWhole = amount >= WHOLE_FROM || Number.isInteger(amount);
  return amount.toFixed(isWhole ? 0 : 1) + suffix;
}

/** Token 数的简写：`850`、`1.2k`、`124k`、`1M`。 */
export function tokenText(tokens: number): string {
  if (tokens >= MILLION) {
    return scaled(tokens, MILLION, 'M');
  }
  return tokens >= THOUSAND ? scaled(tokens, THOUSAND, 'k') : String(tokens);
}

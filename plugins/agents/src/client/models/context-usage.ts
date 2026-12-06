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

/** 上下文用了多少；引擎没报过用量、没说窗口多大时为 `null`。 */
export function contextUsageOf(agent: Agent | null): ContextUsage | null {
  const used = agent?.usage?.contextWindowUsedTokens;
  const max = agent?.usage?.contextWindowMaxTokens;
  if (used === undefined || max === undefined || max <= 0) {
    return null;
  }
  const share = Math.min(1, Math.max(0, used / max));
  const isFilling = share >= FILLING_FROM;
  const level = isFilling ? 'filling' : 'calm';
  return { used, max, share, level: share >= FULL_FROM ? 'full' : level };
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

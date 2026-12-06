import type { ConversationItem, ToolDetail } from '@openatelier/sdk';

/** 对话在跑时此刻在做什么。 */
export type ChatActivity =
  | 'starting'
  | 'thinking'
  | 'replying'
  | 'reading'
  | 'searching'
  | 'editing'
  | 'running'
  | 'delegating'
  | 'working'
  | 'waiting';

const ACTIVITY_BY_DETAIL: Readonly<Partial<Record<ToolDetail['type'], ChatActivity>>> = {
  read: 'reading',
  search: 'searching',
  fetch: 'searching',
  edit: 'editing',
  write: 'editing',
  shell: 'running',
  sub_agent: 'delegating',
};

/**
 * 此刻在做什么，从最后一条看：有请求等着就是在等你；工具还在跑就看是哪一类；工具跑完了还没有下文，是在想下一步。
 * 刚发出去、还没有回音时是在开始。
 */
export function activityOf(
  last: ConversationItem | undefined,
  isWaitingForUser: boolean,
): ChatActivity {
  if (isWaitingForUser) {
    return 'waiting';
  }
  if (last === undefined || last.kind === 'message.user') {
    return 'starting';
  }
  if (last.kind === 'message.assistant') {
    return 'replying';
  }
  if (!('status' in last.data) || last.data.status !== 'running' || !('detail' in last.data)) {
    return 'thinking';
  }
  const { detail } = last.data;
  return ('type' in detail ? ACTIVITY_BY_DETAIL[detail.type] : undefined) ?? 'working';
}

/** 一段时间拆成几小时几分几秒；到了小时就不写秒。 */
export type DurationParts =
  | { readonly unit: 'seconds'; readonly seconds: number }
  | { readonly unit: 'minutes'; readonly minutes: number; readonly seconds: number }
  | { readonly unit: 'hours'; readonly hours: number; readonly minutes: number };

const SECOND_MS = 1000;
const SIXTY = 60;

const ENGINE_DURATION = /^<?(?:(?<hours>\d+)h)? ?(?:(?<minutes>\d+)m)? ?(?:(?<seconds>[\d.]+)s)?$/u;

/** 引擎写的一段时间（`<0.1s`、`12.3s`、`1m 05s`、`1h 02m`）是多少毫秒；认不出返回 `null`。 */
export function engineDurationMs(value: string): number | null {
  const groups = value === '' ? undefined : ENGINE_DURATION.exec(value)?.groups;
  if (groups === undefined) {
    return null;
  }
  const numberOf = (name: string) => Number(groups[name] ?? 0);
  const minutes = numberOf('hours') * SIXTY + numberOf('minutes');
  return Math.round((minutes * SIXTY + numberOf('seconds')) * SECOND_MS);
}

/** 一段时间怎么写，见 {@link DurationParts}。 */
export function durationPartsOf(milliseconds: number): DurationParts {
  const total = Math.max(0, Math.round(milliseconds / SECOND_MS));
  const minutes = Math.floor(total / SIXTY);
  if (minutes === 0) {
    return { unit: 'seconds', seconds: total };
  }
  if (minutes < SIXTY) {
    return { unit: 'minutes', minutes, seconds: total % SIXTY };
  }
  return { unit: 'hours', hours: Math.floor(minutes / SIXTY), minutes: minutes % SIXTY };
}

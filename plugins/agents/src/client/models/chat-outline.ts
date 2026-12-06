import type { TimelineRow } from './chat-timeline.ts';

/** 小横条里的一条：自己说过的一句话。 */
export interface OutlineEntry {
  /** 时间线上那一行的键，跳过去用。 */
  readonly key: string;
  readonly text: string;
}

/** 少于这么多句时不出小横条：一眼看得全，不用找。 */
const MIN_ENTRIES = 2;
/** 视口顶上往下这么多还算「正在看上面那一句」：跳过去时那句话停在顶上留一点空。 */
const CURRENT_SLACK = 60;
// 尺寸、鼓起的范围照内部引擎客户端的提问大纲：附近 3 条按余弦慢慢鼓起来
const REST_WIDTH = 10;
const CURRENT_WIDTH = 18;
const HOT_WIDTH = 26;
const REST_HEIGHT = 2;
const HOT_HEIGHT = 4;
const REACH = 3;
const HALF = 0.5;

/** 长对话左边那一列：已经加载的自己的话，按先后。不到两句时是空的。 */
export function outlineOf(rows: readonly TimelineRow[]): readonly OutlineEntry[] {
  const entries = rows.flatMap((row) =>
    row.kind === 'item' && row.item.kind === 'message.user'
      ? [{ key: row.key, text: row.item.data.text }]
      : [],
  );
  return entries.length < MIN_ENTRIES ? [] : entries;
}

/** 正在看哪一句：视口最上面那一行属于哪句话；还在第一句上面时算第一句。 */
export function currentEntryOf(
  entries: readonly OutlineEntry[],
  topOf: (key: string) => number,
  scrollTop: number,
): string | null {
  const passed = entries.findLast((entry) => topOf(entry.key) <= scrollTop + CURRENT_SLACK);
  return (passed ?? entries[0])?.key ?? null;
}

/** 一条横条多宽多高：离鼠标停着的那条越近越鼓；`distance` 为 `null` 是没停在上面。 */
export function barSizeOf(distance: number | null, isCurrent: boolean) {
  const rest = isCurrent ? CURRENT_WIDTH : REST_WIDTH;
  const isNear = distance !== null && Math.abs(distance) < REACH;
  const swell = isNear ? (1 + Math.cos((Math.PI * distance) / REACH)) * HALF : 0;
  return {
    width: rest + swell * (HOT_WIDTH - rest),
    height: REST_HEIGHT + swell * (HOT_HEIGHT - REST_HEIGHT),
  };
}

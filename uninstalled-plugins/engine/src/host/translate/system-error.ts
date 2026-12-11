/**
 * 内部引擎把回合失败（CLI 被杀、崩溃）也记成一条回复：不带回合号，文字是这个前缀加上错误、`code: N`、CLI 的诊断，
 * 空行隔开；它自己的客户端当普通回复画。模型自己的回复都带回合号，所以「没有回合号、以前缀开头的回复」才是引擎记的
 * 报错。怎么认只写在这里：投影不让它跟前后的回复拼，转条目时翻成出错条目。
 */
import type { EngineItem } from './engine-shapes.ts';

const SYSTEM_ERROR_PREFIX = '[System Error] ';

/** 认报错只看条目本身和它的回合号。 */
interface TimelineLine {
  readonly item: EngineItem;
  readonly turnId: string | undefined;
}

/** 这一行是引擎记的系统报错时，回去掉前缀的报错文字（错误、退出码、诊断原样）；不是就回 undefined。 */
export function systemErrorOf(line: TimelineLine): string | undefined {
  const { item, turnId } = line;
  if (item.type !== 'assistant_message' || turnId !== undefined) {
    return undefined;
  }
  return item.text.startsWith(SYSTEM_ERROR_PREFIX)
    ? item.text.slice(SYSTEM_ERROR_PREFIX.length)
    : undefined;
}

import { open, type FileHandle } from 'node:fs/promises';
import type { PluginId, PluginLog, PluginLogLine } from '@openatelier/protocol';
import { isMissingFile } from '../fs/missing-file.ts';

/** 只读日志文件末尾这么多字节：日志会一直长，看一个插件最近出的事用不着读整份。 */
const PLUGIN_LOG_TAIL_BYTES = 1_048_576; // 1 MiB
/** 最多回这么多行（挑出来的、最近的）。 */
const PLUGIN_LOG_MAX_LINES = 500;

// 一条日志的开头：`<ISO 时间> <级别> [<logger 名字>] <内容>`（log-file.ts 写的样子）；内容里带换行的，后面几行接在这一条上
const ENTRY_START = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z) (\S+) \[([^\]]*)\] ?(.*)$/u;
// 插件 id 是「<作者>.<名字>」，只有小写字母、数字、短横线和一个点（ids.ts）。前面挨着这些（含点）的是别的 id 的后半截；
// 后面挨着字母、数字、短横线的是更长的名字。后面跟点的照算：id 里不会再有第二个点，句末的句点、`<id>/<组件>` 都是提到它
const BEFORE_ID = /[a-z0-9.-]/u;
const AFTER_ID = /[a-z0-9-]/u;

interface Entry {
  readonly at: string;
  readonly level: string;
  readonly name: string;
  text: string;
}

/** `text` 里有没有按边界出现 `id`：`openatelier.test-echo-card-x`、`x.openatelier.test-echo-card` 都不算提到 `openatelier.test-echo-card`，`openatelier.test-echo-card/view` 算。 */
function mentionsPlugin(text: string, id: PluginId): boolean {
  let from = text.indexOf(id);
  while (from !== -1) {
    const before = text[from - 1];
    const after = text[from + id.length];
    const isBounded =
      (before === undefined || !BEFORE_ID.test(before)) &&
      (after === undefined || !AFTER_ID.test(after));
    if (isBounded) {
      return true;
    }
    from = text.indexOf(id, from + 1);
  }
  return false;
}

// 把读到的一段切成一条一条；开头那几行接不上任何一条（从一条的中间读起的）丢掉
function entriesOf(chunk: string): Entry[] {
  const entries: Entry[] = [];
  for (const line of chunk.split('\n')) {
    const match = ENTRY_START.exec(line);
    if (match !== null) {
      const [, at = '', level = '', name = '', text = ''] = match;
      entries.push({ at, level, name, text });
      continue;
    }
    const last = entries.at(-1);
    if (last !== undefined && line.length > 0) {
      last.text = `${last.text}\n${line}`;
    }
  }
  return entries;
}

// 读文件末尾最多 PLUGIN_LOG_TAIL_BYTES 字节；回读到的文字和前面还有没有没读的
async function readTail(path: string): Promise<{ text: string; hasMore: boolean }> {
  let handle: FileHandle;
  try {
    handle = await open(path, 'r');
  } catch (error) {
    if (isMissingFile(error)) {
      // host 还没写过日志
      return { text: '', hasMore: false };
    }
    throw error;
  }
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - PLUGIN_LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(size - start);
    // 量过大小以后文件可能又变短了（轮转、截断）：只要真读到的那些，不把没填的 \0 当成日志
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    return { text: buffer.toString('utf8', 0, bytesRead), hasMore: start > 0 };
  } finally {
    await handle.close();
  }
}

/**
 * host 日志里提到这个插件的行（需求 0257 出入第 1 条，P10）：只读日志末尾一段，挑 logger 名字或内容按边界提到这个 id 的，
 * 回最后 {@link PLUGIN_LOG_MAX_LINES} 条，旧的在前。只回挑出来的，不回整份。日志文件还没有时回空的。
 * @throws 日志文件读不了（权限、是目录）时
 */
export async function pluginLogOf(logFile: string, id: PluginId): Promise<PluginLog> {
  const { text, hasMore } = await readTail(logFile);
  const mentioning = entriesOf(text).filter(
    (entry) => mentionsPlugin(entry.name, id) || mentionsPlugin(entry.text, id),
  );
  const kept = mentioning.slice(-PLUGIN_LOG_MAX_LINES);
  const lines: PluginLogLine[] = kept.map(({ at, level, text: line }) => ({
    at,
    level,
    text: line,
  }));
  return { lines, isTruncated: hasMore || kept.length < mentioning.length };
}

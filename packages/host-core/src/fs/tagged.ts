import type { FsEntry } from '@openatelier/protocol';
import { mapConcurrently } from './concurrency.ts';
import { compareEntries, DEFAULT_ORDER, extensionOf, sortKeyOf } from './entry-order.ts';
import { unavailable } from './fs-errors.ts';
import { listedEntryAt, type PathEntryContext } from './path-entries.ts';
import type { RunSystemCommand } from './system-command.ts';

// 按访达的标签找（需求 0060）：标签记在文件的扩展属性里，Spotlight 建了索引，跟访达点侧栏里的标签一样靠它找

const MDFIND = '/usr/bin/mdfind';
/** 最多列这么多项；再多的在访达里看。 */
export const TAGGED_LIMIT = 500;
// mdfind 的查询串里双引号和反斜杠要转义，不然标签名会拼成别的查询
const QUERY_SPECIAL = /["\\]/gu;
// Spotlight 一般一两秒内答完；整台电脑的标签都找一遍也不该等更久
const MDFIND_TIMEOUT_MS = 10_000;
// 一条路径百来字节，这么大够几十万项；再多的当找不了
const MDFIND_MAX_OUTPUT_BYTES = 64_000_000;
// 跟列目录读条目的并发一样，别一次开几百个文件
const ENTRY_CONCURRENCY = 16;

/** 按标签找要的：是哪个系统、怎么跑系统命令、怎么把路径翻成条目。 */
export interface TaggedSystem {
  readonly platform: NodeJS.Platform;
  readonly run: RunSystemCommand;
  readonly entries: PathEntryContext;
}

async function entryOrSkip(path: string, context: PathEntryContext): Promise<FsEntry | undefined> {
  try {
    return await listedEntryAt(path, context);
  } catch {
    // Spotlight 的索引比磁盘慢：找到的已经不在了、读不了的跳过
    return undefined;
  }
}

function sortable(entry: FsEntry) {
  const isFolder = entry.kind === 'dir' || entry.linkTarget?.kind === 'dir';
  return {
    name: entry.name,
    sortKey: sortKeyOf(entry.name),
    extension: extensionOf(entry.name),
    isFolder,
  };
}

/**
 * 带这个标签的文件和文件夹：文件夹在前、按名字排，最多 {@link TAGGED_LIMIT} 项，多出来的写明截断了。
 * @throws `RemoteError`（`UNAVAILABLE`）：这个系统的后台还不会时（只有 Mac 有访达的标签）
 */
export async function taggedEntries(
  tag: string,
  system: TaggedSystem,
  signal: AbortSignal,
): Promise<{ readonly entries: FsEntry[]; readonly isTruncated: boolean }> {
  if (system.platform !== 'darwin') {
    throw unavailable('这台电脑的后台还不会按标签找');
  }
  const query = `kMDItemUserTags == "${tag.replace(QUERY_SPECIAL, (special) => `\\${special}`)}"`;
  const { stdout } = await system.run(MDFIND, ['-0', query], {
    timeout: MDFIND_TIMEOUT_MS,
    maxBuffer: MDFIND_MAX_OUTPUT_BYTES,
  });
  const paths = stdout.split('\0').filter((path) => path !== '');
  const found = await mapConcurrently(
    paths.slice(0, TAGGED_LIMIT),
    { concurrency: ENTRY_CONCURRENCY, signal },
    (path) => entryOrSkip(path, system.entries),
  );
  const entries = found.filter((entry) => entry !== undefined);
  entries.sort((left, right) => compareEntries(DEFAULT_ORDER, sortable(left), sortable(right)));
  return { entries, isTruncated: paths.length > TAGGED_LIMIT };
}

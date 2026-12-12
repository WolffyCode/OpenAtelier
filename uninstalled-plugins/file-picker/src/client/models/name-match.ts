// 按名字找：按字母跳、搜索当前目录。文件名在 Mac 上可能是 NFD 写法，比之前统一成 NFC，再不分大小写

// 照效果稿和访达：隔这么久再打字就重新开始拼
const TYPE_AHEAD_WINDOW_MS = 800;

/** 按字母跳时到现在为止拼出来的字，和最后一次打字的时刻。 */
export interface TypeAhead {
  readonly typed: string;
  readonly at: number;
}

/** 名字里命中查询词的那一段：在 NFC 写法的名字里，从 `start` 到 `end`（不含）。 */
export interface NameHit {
  readonly start: number;
  readonly end: number;
}

/**
 * 名字比较前统一成什么样：NFC 写法，不分大小写。不按语言区域转小写：土耳其语里 I 会变成 ı，
 * 同一个文件名换了语言就认不出。
 */
export function foldName(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

/** 打了一个字以后拼出来的字：离上一次打字不到 0.8 秒就接在后面，不然重新开始。 */
export function typeAhead(
  previous: TypeAhead | undefined,
  keystroke: { readonly key: string; readonly at: number },
): TypeAhead {
  const isContinuing = previous !== undefined && keystroke.at - previous.at < TYPE_AHEAD_WINDOW_MS;
  const typed = isContinuing ? previous.typed + keystroke.key : keystroke.key;
  return { typed, at: keystroke.at };
}

/** 从头找第一个以拼出来的字开头的名字，给出它的位置；找不到是 -1。 */
export function findTypeAheadMatch(names: readonly string[], typed: string): number {
  const prefix = foldName(typed);
  return names.findIndex((name) => foldName(name).startsWith(prefix));
}

/**
 * 名字里有没有查询词，有就给出命中的那一段。位置按 NFC 写法的名字算，界面高亮时显示 NFC 写法
 * （跟原样看起来一样）。空的查询词不算命中。
 */
export function findNameHit(name: string, query: string): NameHit | undefined {
  const foldedQuery = foldName(query);
  if (foldedQuery === '') {
    return undefined;
  }
  // 每按一个键要筛整个目录：先整串比，没命中的直接走，长度没变的位置一一对应
  const source = name.normalize('NFC');
  const folded = source.toLowerCase();
  const foldedStart = folded.indexOf(foldedQuery);
  if (foldedStart < 0) {
    return undefined;
  }
  const foldedEnd = foldedStart + foldedQuery.length;
  if (folded.length === source.length) {
    return { start: foldedStart, end: foldedEnd };
  }
  const sourceIndexes = foldedToSourceIndexes(source);
  return {
    start: sourceIndexes[foldedStart] ?? source.length,
    end: sourceIndexes[foldedEnd] ?? source.length,
  };
}

/** 小写以后有的字会变长（İ 变成两个码元）：折叠后的每个码元来自原名的第几个码元。 */
function foldedToSourceIndexes(source: string): number[] {
  const sourceIndexes: number[] = [];
  for (let index = 0; index < source.length; index += 1) {
    const lowered = (source[index] ?? '').toLowerCase();
    sourceIndexes.push(...Array.from(lowered, () => index));
  }
  return sourceIndexes;
}

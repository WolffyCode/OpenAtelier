/** 命中的一段：从第几个字开始、几个字。 */
export interface HitRange {
  readonly start: number;
  readonly length: number;
}

// 越小越靠前：整个一样、开头一样、某个词的开头一样、中间含着、按先后能挑出来
const RANKS = { exact: 0, prefix: 1, wordStart: 2, inside: 3, scattered: 4 } as const;
const WORD_BREAK = /[-_:./\s]/u;

function scatteredHits(text: string, query: string): readonly HitRange[] | null {
  const hits: HitRange[] = [];
  let from = 0;
  for (const character of query) {
    const at = text.indexOf(character, from);
    if (at === -1) {
      return null;
    }
    const last = hits.at(-1);
    if (last !== undefined && last.start + last.length === at) {
      hits[hits.length - 1] = { start: last.start, length: last.length + character.length };
    } else {
      hits.push({ start: at, length: character.length });
    }
    from = at + character.length;
  }
  return hits;
}

/** 查的字跟一段文字对得上多少、命中了哪几段；对不上返回 `null`。不分大小写。 */
export function matchOf(
  text: string,
  query: string,
): { readonly rank: number; readonly hits: readonly HitRange[] } | null {
  const haystack = text.toLowerCase();
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return { rank: RANKS.exact, hits: [] };
  }
  const at = haystack.indexOf(needle);
  if (at === -1) {
    const hits = scatteredHits(haystack, needle);
    return hits === null ? null : { rank: RANKS.scattered, hits };
  }
  const hits = [{ start: at, length: needle.length }];
  if (at === 0) {
    return { rank: haystack === needle ? RANKS.exact : RANKS.prefix, hits };
  }
  const isWordStart = WORD_BREAK.test(haystack[at - 1] ?? '');
  return { rank: isWordStart ? RANKS.wordStart : RANKS.inside, hits };
}

/** 按对得上的程度排，一样的按名字排；对不上的去掉。没有查的字时保持原来的先后。 */
export function rankedBy<Item>(
  items: readonly Item[],
  query: string,
  nameOf: (item: Item) => string,
): readonly { readonly item: Item; readonly hits: readonly HitRange[] }[] {
  const matches = items.flatMap((item) => {
    const match = matchOf(nameOf(item), query);
    return match === null ? [] : [{ item, ...match }];
  });
  if (query.trim() === '') {
    return matches;
  }
  return matches.toSorted(
    (left, right) => left.rank - right.rank || nameOf(left.item).localeCompare(nameOf(right.item)),
  );
}

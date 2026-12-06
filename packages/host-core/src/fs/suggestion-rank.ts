// 目录建议的打分，照内部引擎的目录建议（directory-suggestions.ts 的 rank 一组）和它的文字匹配
// （search/text-match.ts 的 scorePathMatch，不开错字容忍）。数越小越靠前。

/** 一项在建议里排第几档、在哪命中：`matchTier` 越小越好，同档再比命中的段、位置、松散程度、深度。 */
export interface RankFields {
  readonly matchTier: number;
  readonly segmentIndex: number;
  readonly matchOffset: number;
  readonly fuzzyScore: number;
}

/** 文字匹配的结果：档位和命中的位置；子序列匹配再带上跨度。 */
interface MatchScore {
  readonly tier: number;
  readonly offset: number;
  readonly spread?: number;
}

/** 完全没命中。 */
export const NO_MATCH_TIER = 5;
const NO_SEGMENT_INDEX = Number.MAX_SAFE_INTEGER;
const NO_MATCH_OFFSET = Number.MAX_SAFE_INTEGER;
const NO_FUZZY_SCORE = Number.MAX_SAFE_INTEGER;
// 路径匹配的档位压到 4 以内，跟文字匹配的最后一档并列
const MAX_PATH_TIER = 4;
const SEGMENT_EXACT_TIER = 0;
const SEGMENT_PREFIX_TIER = 1;
const SEGMENT_SUBSTRING_TIER = 2;
const PATH_SUBSTRING_TIER = 3;
const FUZZY_TIER = 4;

const TIER_EXACT = 0;
const TIER_WHOLE_WORD = 1;
const TIER_PREFIX = 2;
const TIER_WORD_START = 3;
const TIER_SUBSTRING = 4;
const TIER_SUBSEQUENCE = 5;
const WORD_CHARACTER = /[a-z0-9]/u;
const WORD_CHARACTER_ANY_CASE = /[a-z0-9]/iu;
const WHITESPACE = /\s/u;
const SEPARATOR = '/';
const MAX_CONFIDENT_FUZZY_SKIPS_PER_CHARACTER = 2;

function isWordBoundary(character: string | undefined): boolean {
  return character === undefined || !WORD_CHARACTER.test(character);
}

function substringTier(text: string, found: number, length: number): number {
  const startsAtBoundary = found === 0 || isWordBoundary(text[found - 1]);
  const endsAtBoundary = isWordBoundary(text[found + length]);
  if (startsAtBoundary && endsAtBoundary) {
    return TIER_WHOLE_WORD;
  }
  if (found === 0) {
    return TIER_PREFIX;
  }
  return startsAtBoundary ? TIER_WORD_START : TIER_SUBSTRING;
}

function scoreSubstring(query: string, text: string): MatchScore | null {
  let best: MatchScore | null = null;
  let found = text.indexOf(query);
  while (found !== -1) {
    const tier = substringTier(text, found, query.length);
    if (best === null || tier < best.tier) {
      best = { tier, offset: found };
    }
    found = text.indexOf(query, found + 1);
  }
  return best;
}

// 按顺序在一个词里找齐查询的每个字；碰到空白从头再来。返回命中的每个位置
function subsequencePositions(query: string, text: string): number[] | null {
  let positions: number[] = [];
  for (let index = 0; index < text.length && positions.length < query.length; index += 1) {
    const character = text[index] ?? '';
    if (WHITESPACE.test(character)) {
      positions = [];
      continue;
    }
    if (character === query[positions.length]) {
      positions.push(index);
    }
  }
  return positions.length === query.length && positions.length > 0 ? positions : null;
}

function scoreMatch(query: string, text: string): MatchScore | null {
  const lowerQuery = query.toLowerCase();
  const lowerText = text.toLowerCase();
  if (lowerText === lowerQuery) {
    return { tier: TIER_EXACT, offset: 0 };
  }
  const substring = scoreSubstring(lowerQuery, lowerText);
  if (substring !== null) {
    return substring;
  }
  const positions = subsequencePositions(lowerQuery, lowerText);
  if (positions === null) {
    return null;
  }
  const first = positions[0] ?? 0;
  const last = positions.at(-1) ?? first;
  return { tier: TIER_SUBSEQUENCE, offset: first, spread: last - first + 1 };
}

// 去掉字母数字以外的字，记住每个字原来的位置：`ate-lier` 也能用 `atelier` 找到
function compactText(value: string): { readonly value: string; readonly offsets: number[] } {
  let compact = '';
  const offsets: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index] ?? '';
    if (WORD_CHARACTER_ANY_CASE.test(character)) {
      compact += character.toLowerCase();
      offsets.push(index);
    }
  }
  return { value: compact, offsets };
}

function positionsOfScore(query: string, text: string, score: MatchScore): number[] {
  if (score.tier === TIER_EXACT) {
    return range(0, text.length);
  }
  if (score.tier === TIER_SUBSEQUENCE) {
    return subsequencePositions(query.toLowerCase(), text.toLowerCase()) ?? [];
  }
  return range(score.offset, query.length);
}

/** 拿查询跟整条路径（含分隔符）比；直接比不上再去掉标点比。 */
function scorePathMatch(query: string, path: string): MatchScore | null {
  const direct = scoreMatch(query, path);
  if (direct !== null) {
    return direct;
  }
  const compactQuery = compactText(query);
  const compactPath = compactText(path);
  if (compactQuery.value === '' || compactPath.value === '') {
    return null;
  }
  const compactScore = scoreMatch(compactQuery.value, compactPath.value);
  if (compactScore === null) {
    return null;
  }
  return {
    ...compactScore,
    offset: compactPath.offsets[compactScore.offset] ?? compactScore.offset,
  };
}

function pathMatchPositions(query: string, path: string): number[] {
  const direct = scoreMatch(query, path);
  if (direct !== null) {
    return positionsOfScore(query, path, direct);
  }
  const compactQuery = compactText(query);
  const compactPath = compactText(path);
  const compactScore = scoreMatch(compactQuery.value, compactPath.value);
  if (compactScore === null) {
    return [];
  }
  return positionsOfScore(compactQuery.value, compactPath.value, compactScore).map(
    (index) => compactPath.offsets[index] ?? index,
  );
}

// 查询的每个字按顺序出现在 `candidate` 里：返回第一个字的位置加上中间跳过的字数，越小越紧凑
function scoreFuzzySubsequence(query: string, candidate: string): number | null {
  const positions = fuzzyPositions(query, candidate);
  if (positions === null) {
    return null;
  }
  const first = positions[0] ?? 0;
  const last = positions.at(-1) ?? first;
  return first + (last - first + 1 - positions.length);
}

function fuzzyPositions(query: string, candidate: string): number[] | null {
  const positions: number[] = [];
  for (let index = 0; index < candidate.length && positions.length < query.length; index += 1) {
    if (candidate[index] === query[positions.length]) {
      positions.push(index);
    }
  }
  return positions.length === query.length && positions.length > 0 ? positions : null;
}

/** 带路径的查询（`~/Developer/pas`）：只看整条路径匹配得怎么样。 */
export function rankPathMatch(query: string, relativePath: string): RankFields {
  const pathScore = query === '' ? null : scorePathMatch(query, relativePath);
  return {
    matchTier: pathScore === null ? NO_MATCH_TIER : Math.min(pathScore.tier, MAX_PATH_TIER),
    segmentIndex: NO_SEGMENT_INDEX,
    matchOffset: pathScore?.offset ?? NO_MATCH_OFFSET,
    fuzzyScore: pathScore?.spread ?? NO_FUZZY_SCORE,
  };
}

function rankSegmentMatch(
  query: string,
  segments: readonly string[],
  fallback: { readonly matchOffset: number; readonly fuzzyScore: number },
): RankFields | null {
  const tiers: [number, (segment: string) => boolean][] = [
    [SEGMENT_EXACT_TIER, (segment) => segment === query],
    [SEGMENT_PREFIX_TIER, (segment) => segment.startsWith(query)],
    [SEGMENT_SUBSTRING_TIER, (segment) => segment.includes(query)],
  ];
  for (const [matchTier, matches] of tiers) {
    const segmentIndex = segments.findIndex(matches);
    if (segmentIndex >= 0) {
      return { matchTier, segmentIndex, ...fallback };
    }
  }
  return null;
}

/**
 * 只有名字的查询（`atelier`）：先看有没有哪一段正好是它、以它开头、包含它，再看整条路径包含它，
 * 再看最后一段能不能按顺序找齐它的字，最后看整条路径的松散匹配。
 */
export function rankTextMatch(query: string, relativePath: string): RankFields {
  const lowerPath = relativePath.toLowerCase();
  const segments = lowerPath === '.' ? [] : lowerPath.split(SEPARATOR);
  if (query === '') {
    return {
      matchTier: PATH_SUBSTRING_TIER,
      segmentIndex: NO_SEGMENT_INDEX,
      matchOffset: NO_MATCH_OFFSET,
      fuzzyScore: NO_FUZZY_SCORE,
    };
  }
  const offset = lowerPath.indexOf(query);
  const fuzzyScore = scoreFuzzySubsequence(query, segments.at(-1) ?? '');
  const fallback = {
    matchOffset: offset >= 0 ? offset : NO_MATCH_OFFSET,
    fuzzyScore: fuzzyScore ?? NO_FUZZY_SCORE,
  };
  const segmentRank = rankSegmentMatch(query, segments, fallback);
  if (segmentRank !== null) {
    return segmentRank;
  }
  if (offset >= 0) {
    return { matchTier: PATH_SUBSTRING_TIER, segmentIndex: NO_SEGMENT_INDEX, ...fallback };
  }
  if (fuzzyScore !== null) {
    return { matchTier: FUZZY_TIER, segmentIndex: NO_SEGMENT_INDEX, ...fallback };
  }
  return rankPathMatch(query, relativePath);
}

/** 这一项命中得够好：扫过一定数量后有了这样的一项就可以停止扫描（照内部引擎的阈值）。 */
export function isConfidentRank(rank: RankFields, query: string): boolean {
  const maxFuzzyScore = query.length * MAX_CONFIDENT_FUZZY_SKIPS_PER_CHARACTER;
  return (
    rank.matchTier < FUZZY_TIER ||
    (rank.matchTier === FUZZY_TIER && rank.fuzzyScore <= maxFuzzyScore)
  );
}

function segmentStart(segments: readonly string[], segmentIndex: number): number {
  return segments.slice(0, segmentIndex).reduce((start, segment) => start + segment.length + 1, 0);
}

function range(start: number, length: number): number[] {
  return Array.from({ length }, (_, index) => start + index);
}

// 跟 rankTextMatch 的判定一一对应
function textMatchPositions(query: string, relativePath: string, rank: RankFields): number[] {
  const segments = relativePath.toLowerCase().split(SEPARATOR);
  if (rank.segmentIndex !== NO_SEGMENT_INDEX) {
    const segment = segments[rank.segmentIndex] ?? '';
    return range(segmentStart(segments, rank.segmentIndex) + segment.indexOf(query), query.length);
  }
  if (rank.matchTier === PATH_SUBSTRING_TIER) {
    return range(rank.matchOffset, query.length);
  }
  const lastPositions = fuzzyPositions(query, segments.at(-1) ?? '');
  if (rank.matchTier === FUZZY_TIER && lastPositions !== null) {
    const start = segmentStart(segments, segments.length - 1);
    return lastPositions.map((position) => start + position);
  }
  return pathMatchPositions(query, relativePath);
}

/**
 * 界面高亮用的命中位置：`relativePath` 里哪几个字跟查询对上了。跟 {@link rankTextMatch}、{@link rankPathMatch}
 * 的判定一一对应，只在最后要返回的那几项上算。
 */
export function matchPositions(
  query: string,
  relativePath: string,
  rank: RankFields & { readonly isPathQuery: boolean },
): number[] {
  if (query === '' || rank.matchTier === NO_MATCH_TIER) {
    return [];
  }
  if (rank.isPathQuery) {
    return pathMatchPositions(query, relativePath);
  }
  return textMatchPositions(query, relativePath, rank);
}

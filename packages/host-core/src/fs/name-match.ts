// 按名字找文件的匹配和打分（需求 0076）。模糊匹配照 IDEA 的驼峰规则：第一个字落在词首，之后每个字要么紧跟上一个、
// 要么落在词首（`fpm` 对上 file-picker-menu，`watch` 对不上 raw-chat），比 VS Code「字按顺序出现就算」噪音少。
// 分数：名字全对上 > 名字开头对上 > 名字里对上 > 名字驼峰对上 > 路径里对上 > 路径驼峰对上。
// 10 万项里每次查询都要扫一遍：打分不分配内存（名字按在路径里的起点比，不切出来），命中位置只给留下的前几名再算

/** 拿来比的一项：相对文件夹的路径和它的小写，名字从路径的第几个字开始。 */
export interface MatchTarget {
  readonly relative: string;
  readonly lowerRelative: string;
  readonly nameStart: number;
}

/** 一次查询：空格分开的几段（已转小写），和要不要连续匹配。 */
export interface MatchQuery {
  readonly pieces: readonly string[];
  readonly isContiguous: boolean;
}

/** 名字里连着对上的一段：从路径的第几个字起、多长。打分时不展开成数组。 */
interface Run {
  readonly start: number;
  readonly length: number;
}

interface PieceMatch {
  readonly score: number;
  /** 命中的字在路径里的位置：连着的一段，或者驼峰对上的每个字；只在路径里对上时是 `null`（名字里没有命中）。 */
  readonly positions: Run | readonly number[] | null;
}

const WORD_SEPARATORS: ReadonlySet<string> = new Set(['/', '\\', '-', '_', '.', ' ']);
const PATH_MARK = '/';
const WHITESPACE = /\s+/u;
const NOT_FOUND = -1;
// 各种对法的底分，差得够远，同一种对法里的加减分不会越过另一种
const SCORE = {
  exactName: 30_000,
  namePrefix: 20_000,
  nameInside: 15_000,
  nameHump: 10_000,
  pathInside: 6000,
  pathHump: 3000,
} as const;
// 开头对上时，查询占名字越多越好；名字里对上时落在词首加分，越靠后扣分越多（扣到封顶）
const PREFIX_SHARE_WEIGHT = 1000;
const NAME_WORD_START_BONUS = 600;
const NAME_OFFSET_PENALTY_MAX = 50;
const PATH_WORD_START_BONUS = 300;
const PATH_OFFSET_PENALTY_MAX = 200;
const NAME_HUMP_WEIGHT = 20;
const PATH_HUMP_WEIGHT = 10;
// 驼峰对上时每个字 1 分，落在词首再加 8，紧跟上一个再加 5；中间空的字扣分，封顶 30
const HUMP_CHAR = 1;
const HUMP_WORD_START = 8;
const HUMP_ADJACENT = 5;
const HUMP_GAP_PENALTY_MAX = 30;
// 驼峰匹配是回溯搜索，长名字里同一个字出现很多次时步数会爆，到这么多步就当对不上
const HUMP_SEARCH_BUDGET = 2000;

/** 把查询拆成小写的几段；全是空白时没有段。 */
export function piecesOf(query: string): string[] {
  return query.trim().toLowerCase().split(WHITESPACE).filter(Boolean);
}

function isUpper(character: string): boolean {
  return character !== character.toLowerCase();
}

function isLower(character: string): boolean {
  return character !== character.toUpperCase();
}

/** 第 `at` 个字是不是词首：开头、分隔符后面、小写后面的大写（驼峰）。 */
function isWordStart(text: string, at: number): boolean {
  const previous = text[at - 1];
  const current = text[at] ?? '';
  if (previous === undefined || WORD_SEPARATORS.has(previous)) {
    return true;
  }
  return isUpper(current) && isLower(previous);
}

function rangeOf(start: number, length: number): number[] {
  return Array.from({ length }, (_unused, offset) => start + offset);
}

/** 查询的字从 `from` 起在 `lower` 里按顺序都找得到（粗筛，不分配内存）。 */
function hasInOrder(lower: string, piece: string, from: number): boolean {
  let at = from;
  for (const character of piece) {
    at = lower.indexOf(character, at);
    if (at < 0) {
      return false;
    }
    at += 1;
  }
  return true;
}

interface HumpSearch {
  readonly text: string;
  readonly lower: string;
  readonly piece: string;
  readonly positions: number[];
  budget: number;
}

// 第 `index` 个字紧跟在上一个后面行不行（第一个字没有「上一个」）
function placeAdjacent(search: HumpSearch, index: number, from: number): boolean {
  if (index === 0 || search.lower[from] !== search.piece[index]) {
    return false;
  }
  search.positions[index] = from;
  return placeFrom(search, index + 1, from + 1);
}

// 第 `index` 个字放在哪：先试紧跟上一个，再试后面的每个词首
function placeFrom(search: HumpSearch, index: number, from: number): boolean {
  if (index === search.piece.length) {
    return true;
  }
  search.budget -= 1;
  if (search.budget < 0) {
    return false;
  }
  if (placeAdjacent(search, index, from)) {
    return true;
  }
  const character = search.piece[index] ?? '';
  for (
    let at = search.lower.indexOf(character, from);
    at >= 0;
    at = search.lower.indexOf(character, at + 1)
  ) {
    const isTriedAdjacent = index > 0 && at === from;
    if (!isTriedAdjacent && isWordStart(search.text, at)) {
      search.positions[index] = at;
      if (placeFrom(search, index + 1, at + 1)) {
        return true;
      }
    }
  }
  return false;
}

/** 从 `from` 起做驼峰匹配：对上时给每个字在 `text` 里的位置，对不上是 `null`。 */
function humpPositions(target: MatchTarget, piece: string, from: number): number[] | null {
  if (!hasInOrder(target.lowerRelative, piece, from)) {
    return null;
  }
  const search: HumpSearch = {
    text: target.relative,
    lower: target.lowerRelative,
    piece,
    positions: [],
    budget: HUMP_SEARCH_BUDGET,
  };
  return placeFrom(search, 0, from) ? search.positions.slice(0, piece.length) : null;
}

function humpBonus(text: string, positions: readonly number[]): number {
  let score = 0;
  for (const [index, at] of positions.entries()) {
    score += HUMP_CHAR;
    if (isWordStart(text, at)) {
      score += HUMP_WORD_START;
    }
    if (index > 0 && positions[index - 1] === at - 1) {
      score += HUMP_ADJACENT;
    }
  }
  const span = (positions.at(-1) ?? 0) - (positions[0] ?? 0) + 1;
  return score - Math.min(HUMP_GAP_PENALTY_MAX, span - positions.length);
}

// 名字里连续对上：全对上、开头对上、名字里对上（位置都按在路径里算）
function matchNameRun(target: MatchTarget, piece: string): PieceMatch | null {
  const { lowerRelative, nameStart } = target;
  const nameLength = lowerRelative.length - nameStart;
  if (lowerRelative.startsWith(piece, nameStart)) {
    const isExact = nameLength === piece.length;
    const share = Math.round((piece.length / nameLength) * PREFIX_SHARE_WEIGHT);
    const score = isExact ? SCORE.exactName : SCORE.namePrefix + share;
    return { score, positions: { start: nameStart, length: piece.length } };
  }
  const at = lowerRelative.indexOf(piece, nameStart + 1);
  if (at === NOT_FOUND) {
    return null;
  }
  const offset = at - nameStart;
  const bonus = isWordStart(target.relative, at) ? NAME_WORD_START_BONUS : 0;
  const score = SCORE.nameInside + bonus - Math.min(offset, NAME_OFFSET_PENALTY_MAX);
  return { score, positions: { start: at, length: piece.length } };
}

function matchName(target: MatchTarget, piece: string, isContiguous: boolean): PieceMatch | null {
  const run = matchNameRun(target, piece);
  if (run !== null || isContiguous) {
    return run;
  }
  const positions = humpPositions(target, piece, target.nameStart);
  if (positions === null) {
    return null;
  }
  return {
    score: SCORE.nameHump + humpBonus(target.relative, positions) * NAME_HUMP_WEIGHT,
    positions,
  };
}

function matchPath(target: MatchTarget, piece: string, isContiguous: boolean): PieceMatch | null {
  const at = target.lowerRelative.indexOf(piece);
  if (at !== NOT_FOUND) {
    const bonus = isWordStart(target.relative, at) ? PATH_WORD_START_BONUS : 0;
    return {
      score: SCORE.pathInside + bonus - Math.min(at, PATH_OFFSET_PENALTY_MAX),
      positions: null,
    };
  }
  if (isContiguous) {
    return null;
  }
  const positions = humpPositions(target, piece, 0);
  if (positions === null) {
    return null;
  }
  return {
    score: SCORE.pathHump + humpBonus(target.relative, positions) * PATH_HUMP_WEIGHT,
    positions: null,
  };
}

function matchPiece(target: MatchTarget, piece: string, isContiguous: boolean): PieceMatch | null {
  // 带 / 的一段是在说路径，只对路径
  const byName = piece.includes(PATH_MARK) ? null : matchName(target, piece, isContiguous);
  return byName ?? matchPath(target, piece, isContiguous);
}

function isPossible(target: MatchTarget, query: MatchQuery): boolean {
  // 先用不分配内存的粗筛挡掉绝大多数：名字是路径的最后一段，路径对不上名字也对不上
  return query.pieces.every((piece) =>
    query.isContiguous
      ? target.lowerRelative.includes(piece)
      : hasInOrder(target.lowerRelative, piece, 0),
  );
}

/** 一项对不对得上这次查询：每一段都要对上，分数相加；对不上是 `null`。 */
export function scoreTarget(target: MatchTarget, query: MatchQuery): number | null {
  if (!isPossible(target, query)) {
    return null;
  }
  let score = 0;
  for (const piece of query.pieces) {
    const matched = matchPiece(target, piece, query.isContiguous);
    if (matched === null) {
      return null;
    }
    score += matched.score;
  }
  return score;
}

/** 对上了的一项，名字里命中的字的位置（从名字开头算，从小到大）；只在路径里对上的段不算。 */
export function nameHitsOf(target: MatchTarget, query: MatchQuery): number[] {
  const hits = new Set<number>();
  for (const piece of query.pieces) {
    const positions = matchPiece(target, piece, query.isContiguous)?.positions ?? [];
    const absolute = 'start' in positions ? rangeOf(positions.start, positions.length) : positions;
    absolute.forEach((at) => hits.add(at - target.nameStart));
  }
  return [...hits].toSorted((left, right) => left - right);
}

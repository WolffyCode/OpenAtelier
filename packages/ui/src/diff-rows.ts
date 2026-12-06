/** 统一 diff 里的一行：加的、删的、没变的，或者两段改动之间的间隔。 */
export interface DiffRow {
  readonly kind: 'added' | 'removed' | 'context' | 'gap';
  /** 去掉开头那个符号以后的文字；间隔是 `@@` 后面那一截（常常是函数名）。 */
  readonly text: string;
  /** 行号：删的写旧文件的，别的写新文件的；diff 没带位置、间隔时为 `null`。 */
  readonly lineNumber: number | null;
}

const ADDED = '+';
const REMOVED = '-';
const OLD_FILE = '--- ';
const NEW_FILE = '+++ ';
const NO_NEWLINE = '\\ ';
const FILE_PREAMBLE =
  /^(?:diff --git |index |new file mode |deleted file mode |similarity index )/u;
const HUNK =
  /^@@ -(?<oldStart>\d+)(?:,(?<oldCount>\d+))? \+(?<newStart>\d+)(?:,(?<newCount>\d+))? @@ ?(?<label>.*)$/u;

interface Hunk {
  oldLine: number;
  newLine: number;
  oldLeft: number;
  newLeft: number;
}

function hunkOf(line: string): { hunk: Hunk; label: string } | null {
  const groups = HUNK.exec(line)?.groups;
  if (groups === undefined) {
    return null;
  }
  return {
    hunk: {
      oldLine: Number(groups['oldStart']),
      newLine: Number(groups['newStart']),
      oldLeft: Number(groups['oldCount'] ?? 1),
      newLeft: Number(groups['newCount'] ?? 1),
    },
    label: groups['label'] ?? '',
  };
}

function hasLinesLeft(hunk: Hunk): boolean {
  return hunk.oldLeft > 0 || hunk.newLeft > 0;
}

// 一段改动里的一行，同时把行号往下数；`hunk` 为 null 是没带位置的 diff
function rowOf(line: string, hunk: Hunk | null): DiffRow {
  const text = line.slice(1);
  if (line.startsWith(REMOVED)) {
    const lineNumber = hunk?.oldLine ?? null;
    if (hunk !== null) {
      hunk.oldLine += 1;
      hunk.oldLeft -= 1;
    }
    return { kind: 'removed', text, lineNumber };
  }
  const lineNumber = hunk?.newLine ?? null;
  if (hunk !== null) {
    hunk.newLine += 1;
    hunk.newLeft -= 1;
  }
  if (line.startsWith(ADDED)) {
    return { kind: 'added', text, lineNumber };
  }
  if (hunk !== null) {
    hunk.oldLine += 1;
    hunk.oldLeft -= 1;
  }
  return { kind: 'context', text, lineNumber };
}

// `--- 旧文件` 和 `+++ 新文件` 总是挨着的两行，单独一行的不是文件头
function isFileHeader(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? '';
  const isOldFile = line.startsWith(OLD_FILE) && (lines[index + 1] ?? '').startsWith(NEW_FILE);
  const isNewFile = line.startsWith(NEW_FILE) && (lines[index - 1] ?? '').startsWith(OLD_FILE);
  return isOldFile || isNewFile || FILE_PREAMBLE.test(line);
}

// 不是文件内容的行：「末尾没有换行」的说明，和两段改动之外的文件头
function isNotContent(lines: readonly string[], index: number, isInsideHunk: boolean): boolean {
  const isRemark = (lines[index] ?? '').startsWith(NO_NEWLINE);
  return isRemark || (!isInsideHunk && isFileHeader(lines, index));
}

// 第一段前面的间隔没写函数名时没有意义
function withoutBlankStart(rows: readonly DiffRow[]): readonly DiffRow[] {
  const [first, ...rest] = rows;
  return first?.kind === 'gap' && first.text === '' ? rest : rows;
}

/**
 * 把统一 diff 拆成一行一行。文件头不算内容：它只出现在一段改动之外，所以段内删掉的 `-- 注释`（写成 `--- 注释`）
 * 照样是删的。没有 `@@` 的（只给了改前改后）也认，只是没有行号。
 */
export function diffRowsOf(diff: string): readonly DiffRow[] {
  if (diff === '') {
    return [];
  }
  const lines = diff.replace(/\n$/u, '').split('\n');
  const rows: DiffRow[] = [];
  let hunk: Hunk | null = null;
  for (const [index, line] of lines.entries()) {
    const isInsideHunk: boolean = hunk !== null && hasLinesLeft(hunk);
    const started: ReturnType<typeof hunkOf> = isInsideHunk ? null : hunkOf(line);
    if (started !== null) {
      ({ hunk } = started);
      rows.push({ kind: 'gap', text: started.label, lineNumber: null });
    } else if (!isNotContent(lines, index, isInsideHunk)) {
      rows.push(rowOf(line, hunk));
    }
  }
  return withoutBlankStart(rows);
}

/** 数一段统一 diff 里加了几行、删了几行。 */
export function countDiffLines(diff: string): { readonly added: number; readonly removed: number } {
  const rows = diffRowsOf(diff);
  return {
    added: rows.filter((row) => row.kind === 'added').length,
    removed: rows.filter((row) => row.kind === 'removed').length,
  };
}

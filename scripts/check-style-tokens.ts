/**
 * 写死的颜色和字号门禁（需求 0103）：界面的颜色、字号只用外观令牌（docs/code-style.md「界面」），换主题、改字号才跟得上。
 * 扫包、插件、入口和测试用的示例插件：样式里写死的颜色（`#hex`、`rgb()`、`rgba()`、`hsl()`、`hsla()`、`white`、`black`）
 * 和字号（`font-size`、`font` 简写里的 `px`、`em`、`rem`），TS 里写成字符串的颜色。
 * 还没收完的文件记在基线表里，只许往下降：多了失败；少了也失败，提示跑 `--lower-baseline` 把基线改小。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { listRepositoryFiles } from './lib/git.ts';
import { isReadableTextFile } from './lib/text-files.ts';

/** 基线表：还没收完的文件各有几处写死。 */
export const BASELINE_PATH = 'scripts/style-tokens-baseline.json';
/** 收完一批以后跑它：基线只改小、降到 0 的删掉，不会改大。 */
const LOWER_BASELINE_FLAG = '--lower-baseline';
// 基线表的缩进，跟 Prettier 排 JSON 的一样
const BASELINE_INDENT = 2;

const SCANNED_ROOTS = ['packages/', 'plugins/', 'apps/', 'tests/fixtures/plugins/'];
// 主题数据本来就是写颜色的地方
const THEME_DATA_DIR = 'packages/client-core/src/appearance/themes/';
// 测试对着算出来的颜色、字号断言
const TEST_FILE = /\.test\.tsx?$/;
const STYLE_EXTENSION = '.css';
const SCRIPT_EXTENSIONS: ReadonlySet<string> = new Set(['.ts', '.tsx']);

/** 一处写死的值：第几行、是颜色还是字号、那一行写的什么。 */
export interface StyleLiteral {
  readonly line: number;
  readonly kind: '颜色' | '字号';
  readonly text: string;
}

const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
const NOT_LINE_BREAK = /[^\n]/g;
const DECLARATION = /([\w-]+)\s*:\s*([^;{}]+)/g;
const CSS_COLOR = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?)\(|\b(?:white|black)\b/gi;
const SCRIPT_COLOR = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?)\(/gi;
const FONT_PROPERTIES: ReadonlySet<string> = new Set(['font', 'font-size']);
const ABSOLUTE_SIZE = /\d(?:px|r?em)\b/i;
const STRING_LITERAL = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
// 同一行写了带理由的这个注释就放行，只给图形里的字这类确实不该跟主题、字号变的地方用，grep 得出所有放行处
const ALLOW_MARKER = /(?:\/\*|\/\/)\s*style-tokens:\s*[^\s*]/;

/** 这个文件归不归门禁查。 */
export function isScannedPath(path: string): boolean {
  const isUnderRoot = SCANNED_ROOTS.some((root) => path.startsWith(root));
  const extension = extname(path);
  const isStyleOrScript = extension === STYLE_EXTENSION || SCRIPT_EXTENSIONS.has(extension);
  return (
    isUnderRoot && isStyleOrScript && !path.startsWith(THEME_DATA_DIR) && !TEST_FILE.test(path)
  );
}

function lineAt(content: string, offset: number): number {
  return content.slice(0, offset).split('\n').length;
}

function literalsOf(
  kind: StyleLiteral['kind'],
  count: number,
  at: { readonly line: number; readonly text: string },
): StyleLiteral[] {
  return Array.from({ length: count }, () => ({ line: at.line, kind, text: at.text }));
}

function cssLiterals(content: string): StyleLiteral[] {
  // 注释换成等长的空白：位置不变，行号才对得上
  const code = content.replace(CSS_COMMENT, (comment) => comment.replace(NOT_LINE_BREAK, ' '));
  const lines = content.split('\n');
  return [...code.matchAll(DECLARATION)].flatMap((declaration) => {
    const [, property = '', value = ''] = declaration;
    const line = lineAt(code, declaration.index);
    const text = lines[line - 1] ?? '';
    if (ALLOW_MARKER.test(text)) {
      return [];
    }
    const at = { line, text: text.trim() };
    const isFontSize = FONT_PROPERTIES.has(property.toLowerCase()) && ABSOLUTE_SIZE.test(value);
    return [
      ...literalsOf('颜色', value.match(CSS_COLOR)?.length ?? 0, at),
      ...literalsOf('字号', isFontSize ? 1 : 0, at),
    ];
  });
}

function scriptLiterals(content: string): StyleLiteral[] {
  const lines = content.split('\n');
  return [...content.matchAll(STRING_LITERAL)].flatMap((literal) => {
    const line = lineAt(content, literal.index);
    const text = lines[line - 1] ?? '';
    if (ALLOW_MARKER.test(text)) {
      return [];
    }
    return literalsOf('颜色', literal[0].match(SCRIPT_COLOR)?.length ?? 0, {
      line,
      text: text.trim(),
    });
  });
}

/** 一个文件里写死的颜色和字号；不归门禁查的类型是空的。 */
export function findStyleLiterals(path: string, content: string): StyleLiteral[] {
  const extension = extname(path);
  if (extension === STYLE_EXTENSION) {
    return cssLiterals(content);
  }
  return SCRIPT_EXTENSIONS.has(extension) ? scriptLiterals(content) : [];
}

/** 跟基线比的结果：没过的说明，和只往下改过的基线。 */
export interface BaselineCheck {
  readonly failures: readonly string[];
  readonly lowered: Readonly<Record<string, number>>;
}

function failureOf(path: string, literals: readonly StyleLiteral[], allowed: number): string[] {
  const count = literals.length;
  if (count > allowed) {
    const where = literals.map(
      (literal) => `    ${literal.line} 行${literal.kind}：${literal.text}`,
    );
    return [`${path}：写死了 ${count} 处，基线是 ${allowed}，改用外观令牌：`, ...where];
  }
  if (count < allowed) {
    return [
      `${path}：只剩 ${count} 处，基线还写着 ${allowed}，跑 pnpm check:style-tokens ${LOWER_BASELINE_FLAG} 把基线改小`,
    ];
  }
  return [];
}

/** 每个文件跟基线比：多了、少了都算没过；基线只往下改。 */
export function compareWithBaseline(
  found: ReadonlyMap<string, readonly StyleLiteral[]>,
  baseline: Readonly<Record<string, number>>,
): BaselineCheck {
  const paths = [...new Set([...found.keys(), ...Object.keys(baseline)])].toSorted();
  const failures: string[] = [];
  const lowered: Record<string, number> = {};
  for (const path of paths) {
    const literals = found.get(path) ?? [];
    const allowed = baseline[path] ?? 0;
    failures.push(...failureOf(path, literals, allowed));
    const kept = Math.min(literals.length, allowed);
    if (kept > 0) {
      lowered[path] = kept;
    }
  }
  return { failures, lowered };
}

/**
 * 读基线表。
 * @throws 不是「路径 → 正整数」时
 */
export function parseBaseline(text: string): Record<string, number> {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${BASELINE_PATH} 要是「路径 → 处数」`);
  }
  const entries = Object.entries(parsed);
  const wrong = entries.find(([, count]) => !Number.isInteger(count) || Number(count) <= 0);
  if (wrong !== undefined) {
    throw new Error(`${BASELINE_PATH} 里 ${wrong[0]} 的处数要是正整数`);
  }
  return Object.fromEntries(entries.map(([path, count]) => [path, Number(count)]));
}

/** 整个仓库里归门禁查的文件，和各自写死的地方（只列有的）。 */
export function scanRepository(): Map<string, StyleLiteral[]> {
  const found = new Map<string, StyleLiteral[]>();
  for (const path of listRepositoryFiles()) {
    if (!isScannedPath(path) || !isReadableTextFile(path)) {
      continue;
    }
    const literals = findStyleLiterals(path, readFileSync(path, 'utf8'));
    if (literals.length > 0) {
      found.set(path, literals);
    }
  }
  return found;
}

/** 基线表的文字：键排好序，跟 Prettier 排出来的一样。 */
export function baselineText(baseline: Readonly<Record<string, number>>): string {
  return `${JSON.stringify(baseline, null, BASELINE_INDENT)}\n`;
}

if (import.meta.main) {
  const found = scanRepository();
  const isLowering = process.argv.includes(LOWER_BASELINE_FLAG);
  let baseline = parseBaseline(readFileSync(BASELINE_PATH, 'utf8'));
  if (isLowering) {
    baseline = compareWithBaseline(found, baseline).lowered;
    writeFileSync(BASELINE_PATH, baselineText(baseline));
    console.log(`基线改小了：${BASELINE_PATH}`);
  }
  const { failures } = compareWithBaseline(found, baseline);
  if (failures.length > 0) {
    console.error(
      '写死的颜色和字号门禁没通过。颜色、字号用外观令牌 var(--oa-…)，见 docs/code-style.md「界面」：',
    );
    failures.forEach((failure) => console.error(`  ${failure}`));
    process.exit(1);
  }
  const total = Object.values(baseline).reduce((sum, count) => sum + count, 0);
  console.log(
    `写死的颜色和字号门禁通过：基线里还有 ${Object.keys(baseline).length} 个文件、${total} 处`,
  );
}

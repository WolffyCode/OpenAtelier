/**
 * CSS 模块类名门禁（需求 0223）：代码里 `import styles from './x.module.css'` 以后用的 `styles.foo`、`styles['foo']`，
 * `x.module.css` 里得真有 `.foo`（或叫 `foo` 的 `@keyframes`）。用了不存在的类，Vite 给的是 `undefined`，界面上那块
 * 默默没了样式（0195 误删设置页 `.status` 就是这样漏过去的）。`styles[变量]` 这种看不出名字的不查。全仓库有一处对不上就挂。
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { listRepositoryFiles } from './lib/git.ts';
import { isReadableTextFile } from './lib/text-files.ts';

const SCANNED_ROOTS = ['packages/', 'plugins/', 'apps/', 'tests/'];
const SCRIPT_EXTENSIONS: ReadonlySet<string> = new Set(['.ts', '.tsx']);

const MODULE_IMPORT =
  /import\s+([A-Za-z_$][\w$]*)\s+from\s+['"](\.{1,2}\/[^'"]+\.module\.css)['"]/g;
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /(^|[^:'"\\])\/\/[^\n]*/g;
const NOT_LINE_BREAK = /[^\n]/g;
const IDENTIFIER = '[A-Za-z_$][\\w$]*';
const CLASS_IN_SELECTOR = /\.(-?[_a-zA-Z][\w-]*)/g;
const GLOBAL_PART = /:global\([^)]*\)/g;
const KEYFRAMES = /^@(?:-webkit-)?keyframes\s+([\w-]+)/;
const AT_RULE = /^@/;

/** 代码里一处用到了 CSS 模块里没有的名字。 */
export interface MissingClass {
  readonly file: string;
  readonly line: number;
  /** 代码里写的，如 `styles.status`。 */
  readonly usage: string;
  readonly cssFile: string;
}

function blankOut(text: string): string {
  return text.replace(NOT_LINE_BREAK, ' ');
}

/** 注释换成等长的空白：位置不变，行号对得上；注释里提到的 `styles.foo` 不算。 */
function withoutComments(content: string): string {
  return content
    .replace(BLOCK_COMMENT, blankOut)
    .replace(
      LINE_COMMENT,
      (match, before: string) => before + blankOut(match.slice(before.length)),
    );
}

function lineAt(content: string, offset: number): number {
  return content.slice(0, offset).split('\n').length;
}

/** `{` 前面那一段交出来的名字：`@keyframes` 的名字，或者选择器里的类；别的 `@` 规则没有。 */
function namesInPrelude(prelude: string): string[] {
  const keyframes = KEYFRAMES.exec(prelude);
  if (keyframes?.[1] !== undefined) {
    return [keyframes[1]];
  }
  if (AT_RULE.test(prelude)) {
    return [];
  }
  const local = prelude.replace(GLOBAL_PART, ' ');
  return [...local.matchAll(CLASS_IN_SELECTOR)].map((match) => match[1] ?? '');
}

/** 一个 CSS 模块交出来的名字：选择器里的类（`:global(...)` 里的不算）和 `@keyframes` 的名字。 */
export function exportedNames(css: string): Set<string> {
  const code = css.replace(BLOCK_COMMENT, ' ');
  const names = new Set<string>();
  let start = 0;
  for (let index = 0; index < code.length; index += 1) {
    const char = code[index];
    if (char === '}' || char === ';') {
      start = index + 1;
    } else if (char === '{') {
      namesInPrelude(code.slice(start, index).trim()).forEach((name) => names.add(name));
      start = index + 1;
    }
  }
  return names;
}

/** 一个模块对象被用到的名字：`x.foo` 和 `x['foo']`，带行号。 */
function usagesOf(code: string, binding: string): { name: string; usage: string; line: number }[] {
  // 前面是路径、引号里的（如 `'./styles.module.css'`）不是在用这个对象
  const notPartOfOther = `(?<![\\w$./'"-])`;
  const dot = new RegExp(`${notPartOfOther}${binding}\\??\\.(${IDENTIFIER})`, 'g');
  const bracket = new RegExp(
    `${notPartOfOther}${binding}\\??\\.?\\[\\s*['"]([^'"]+)['"]\\s*\\]`,
    'g',
  );
  return [...code.matchAll(dot), ...code.matchAll(bracket)].map((match) => ({
    name: match[1] ?? '',
    usage: match[0],
    line: lineAt(code, match.index),
  }));
}

/**
 * 一个代码文件里用到、但对应 CSS 模块里没有的名字。`readCss` 按仓库里的路径读 CSS，读不到返回 `undefined`
 * （import 的文件不存在由类型检查和构建管，这里不重复报）。
 */
export function findMissingClasses(
  file: string,
  content: string,
  readCss: (cssFile: string) => string | undefined,
): MissingClass[] {
  const code = withoutComments(content);
  return [...code.matchAll(MODULE_IMPORT)].flatMap((imported) => {
    const [, binding = '', specifier = ''] = imported;
    const cssFile = normalize(join(dirname(file), specifier));
    const css = readCss(cssFile);
    if (css === undefined) {
      return [];
    }
    const names = exportedNames(css);
    return usagesOf(code, binding)
      .filter((each) => !names.has(each.name))
      .map((each) => ({ file, line: each.line, usage: each.usage, cssFile }));
  });
}

/** 报错时的一行：`<文件>:<行> <写法> → <CSS 文件> 里没有`。 */
export function describeMissing(missing: MissingClass): string {
  return `${missing.file}:${String(missing.line)} ${missing.usage} → ${missing.cssFile} 里没有`;
}

/** 这个文件归不归门禁查。 */
export function isScannedPath(path: string): boolean {
  return (
    SCANNED_ROOTS.some((root) => path.startsWith(root)) && SCRIPT_EXTENSIONS.has(extname(path))
  );
}

/** 整个仓库里用了 CSS 模块里没有的名字的地方。 */
export function scanRepository(): MissingClass[] {
  return listRepositoryFiles()
    .filter((path) => isScannedPath(path) && isReadableTextFile(path))
    .flatMap((path) => findMissingClasses(path, readFileSync(path, 'utf8'), readRepositoryCss));
}

function readRepositoryCss(cssFile: string): string | undefined {
  return existsSync(cssFile) ? readFileSync(cssFile, 'utf8') : undefined;
}

if (import.meta.main) {
  const missing = scanRepository();
  if (missing.length > 0) {
    console.error(
      ['用了 CSS 模块里没有的类：', ...missing.map((each) => `  ${describeMissing(each)}`)].join(
        '\n',
      ),
    );
    process.exit(1);
  }
  console.log('CSS 模块类名门禁通过');
}

import { createScanner, SyntaxKind, type Scanner } from 'typescript/unstable/ast';

export interface SourceToken {
  readonly text: string;
  readonly value: string;
  readonly isString: boolean;
  readonly start: number;
}

export interface PluginSource {
  readonly path: string;
  readonly content: string;
  readonly code: string;
  readonly tokens: readonly SourceToken[];
}

export interface PluginProblem {
  readonly path: string;
  readonly line: number;
  readonly rule: string;
  readonly message: string;
  readonly severity: 'error' | 'warning';
}

/** 保留位置，剔除注释；字符串单列，避免把文案里的代码当访问。 */
export function readSource(path: string, content: string): PluginSource {
  const scanner = createScanner(true, undefined, content);
  const tokens: SourceToken[] = [];
  const fragments: string[] = [];
  let end = 0;
  const state = { depth: 0, templates: [] as number[] };
  while (scanCodeToken(scanner, tokens.at(-1)?.text, state) !== SyntaxKind.EndOfFile) {
    if (scanner.getTokenEnd() <= end) {
      throw new Error(`${path}：词法扫描未前进，位置 ${end}`);
    }
    const start = scanner.getTokenStart();
    const text = scanner.getTokenText();
    const kind = scanner.getToken();
    const isString = STRING_KINDS.has(kind);
    const isIgnored = isString || kind === SyntaxKind.RegularExpressionLiteral;
    tokens.push({ text, value: isString ? scanner.getTokenValue() : text, isString, start });
    fragments.push(content.slice(end, start).replace(/[^\n]/g, ' '));
    fragments.push(isIgnored ? text.replace(/[^\n]/g, ' ') : text);
    end = scanner.getTokenEnd();
  }
  return { path, content, code: fragments.join(''), tokens };
}

export function problemAt(
  source: PluginSource,
  rule: string,
  detail: string | readonly [string, number],
): PluginProblem {
  const [message, start] = typeof detail === 'string' ? [detail, 0] : detail;
  return {
    path: source.path,
    line: source.content.slice(0, start).split('\n').length,
    rule,
    message,
    severity: 'error',
  };
}

/** 测试代码不代表插件的运行期依赖；示例插件自己的生产源码仍接受检查。 */
export function isProductSource(path: string): boolean {
  return (
    /\.tsx?$/.test(path) &&
    !/\.(test|spec)\./.test(path) &&
    !/(^|\/)(testing|__tests__|__fixtures__)(\/|\.tsx?$)/.test(path) &&
    !/-testing\.tsx?$/.test(path)
  );
}

/** 按成对括号找结束位置，签名里的对象类型和默认参数不算额外参数。 */
export function closingToken(tokens: readonly SourceToken[], start: number): number {
  const closing: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
  const stack: string[] = [];
  for (let index = start; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined || token.isString) {
      continue;
    }
    const close = closing[token.text];
    if (close !== undefined) {
      stack.push(close);
    } else if (token.text === stack.at(-1)) {
      stack.pop();
      if (stack.length === 0) {
        return index;
      }
    }
  }
  return tokens.length;
}

const STRING_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.StringLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateHead,
  SyntaxKind.TemplateMiddle,
  SyntaxKind.TemplateTail,
]);

function scanCodeToken(
  scanner: Scanner,
  previous: string | undefined,
  state: { depth: number; templates: number[] },
): SyntaxKind {
  let kind = scanner.scan();
  if (
    kind === SyntaxKind.SlashToken &&
    /^(?:=|\(|\[|,|:|return|=>|!|\?|;)$/.test(previous ?? '=')
  ) {
    kind = scanner.reScanSlashToken();
  }
  if (kind === SyntaxKind.CloseBraceToken && state.templates.at(-1) === state.depth) {
    kind = scanner.reScanTemplateToken(false);
    if (kind === SyntaxKind.TemplateTail) {
      state.templates.pop();
    }
  } else if (kind === SyntaxKind.OpenBraceToken) {
    state.depth += 1;
  } else if (kind === SyntaxKind.CloseBraceToken) {
    state.depth -= 1;
  }
  if (kind === SyntaxKind.TemplateHead) {
    state.templates.push(state.depth);
  }
  return kind;
}

export function topLevelTokenIndices(tokens: readonly SourceToken[]): number[] {
  const indices: number[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    indices.push(index);
    if (['(', '[', '{'].includes(tokens[index]?.text ?? '')) {
      index = closingToken(tokens, index);
    }
  }
  return indices;
}

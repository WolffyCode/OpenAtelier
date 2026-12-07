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
    /^(?:=|\(|\[|,|:|return|=>|!|\?|;|&&|\|\||\?\?|\{|\})$/.test(previous ?? '=')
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

export interface SourceBinding {
  readonly name: string;
  readonly local: string;
  readonly start: number;
  readonly module?: string;
}

export interface ConstantDeclaration {
  readonly name: string;
  readonly start: number;
  readonly initializer: readonly SourceToken[];
}

/** 只读模块顶层；同名局部变量不能改变插件声明。 */
export function topLevelConstants(source: PluginSource): ConstantDeclaration[] {
  const indices = topLevelTokenIndices(source.tokens);
  return indices.flatMap((index) => {
    if (source.tokens[index]?.text !== 'const') {
      return [];
    }
    const following = indices.filter((position) => position > index);
    const end =
      following.find((position) => [';', 'export'].includes(source.tokens[position]?.text ?? '')) ??
      source.tokens.length;
    return constantDeclarators(source.tokens.slice(index + 1, end));
  });
}

function constantStarts(tokens: readonly SourceToken[]): number[] {
  const starts = [0];
  let hasInitializer = false;
  for (const index of topLevelTokenIndices(tokens)) {
    const token = tokens[index]?.text;
    if (token === '=') {
      hasInitializer = true;
    }
    if (token === ',' && hasInitializer) {
      starts.push(index + 1);
      hasInitializer = false;
    }
  }
  return starts;
}

function constantDeclarators(tokens: readonly SourceToken[]): ConstantDeclaration[] {
  const starts = constantStarts(tokens);
  return starts.flatMap((start, index) => {
    const end = starts[index + 1] === undefined ? tokens.length : (starts[index + 1] ?? 0) - 1;
    const declaration = tokens.slice(start, end);
    const name = declaration[0];
    const equals = topLevelTokenIndices(declaration).find(
      (position) => declaration[position]?.text === '=',
    );
    if (name === undefined || equals === undefined) {
      return [];
    }
    return [{ name: name.text, start: name.start, initializer: declaration.slice(equals + 1) }];
  });
}

function namedBindings(tokens: readonly SourceToken[], opening: number): SourceBinding[] {
  const end = closingToken(tokens, opening);
  const after = tokens.slice(end + 1);
  const module = after[0]?.text === 'from' ? after[1]?.value : undefined;
  const body = tokens.slice(opening + 1, end);
  const starts = [0, ...body.flatMap((token, index) => (token.text === ',' ? [index + 1] : []))];
  return starts.flatMap((start) => {
    const [first, second] = body.slice(start);
    const isTypeModifier =
      first?.text === 'type' && second !== undefined && !['as', ','].includes(second.text);
    const localIndex = start + (isTypeModifier ? 1 : 0);
    const local = body[localIndex];
    if (local === undefined) {
      return [];
    }
    const aliasTokens = body.slice(localIndex + 1);
    const alias = aliasTokens[0]?.text === 'as' ? (aliasTokens[1] ?? local) : local;
    return [
      {
        name: alias.text,
        local: local.text,
        start: local.start,
        ...(module === undefined ? {} : { module }),
      },
    ];
  });
}

function declarationBinding(source: PluginSource, index: number): SourceBinding[] {
  const rest = source.tokens.slice(index + 1);
  const next = rest[0]?.text === 'async' ? rest.slice(1) : rest;
  const kind = next[0];
  if (kind === undefined) {
    return [];
  }
  if (kind.text === 'default' || kind.text === '*') {
    return [{ name: kind.text, local: kind.text, start: kind.start }];
  }
  if (kind.text === '{') {
    return namedBindings(source.tokens, index + 1);
  }
  if (kind.text === 'const') {
    const end =
      topLevelTokenIndices(next).find((position) => next[position]?.text === ';') ?? next.length;
    return constantDeclarators(next.slice(1, end)).map((item) => ({
      name: item.name,
      local: item.name,
      start: item.start,
    }));
  }
  const name = next[1];
  return name === undefined ? [] : [{ name: name.text, local: name.text, start: name.start }];
}

/** 配置和插件入口共用同一份命名导入、导出解释；不追运行期计算。 */
export function topLevelBindings(source: PluginSource, kind: 'export' | 'import'): SourceBinding[] {
  return topLevelTokenIndices(source.tokens).flatMap((index) =>
    source.tokens[index]?.text === kind ? declarationBinding(source, index) : [],
  );
}

/** 只认顶层具名函数，或顶层 const 的箭头函数（允许变量类型注解）。 */
export function topLevelParameters(
  source: PluginSource,
  name: string,
): readonly SourceToken[] | undefined {
  const indices = topLevelTokenIndices(source.tokens);
  const declaration = indices.find(
    (index) => source.tokens[index]?.text === 'function' && source.tokens[index + 1]?.text === name,
  );
  let tokens: readonly SourceToken[];
  if (declaration === undefined) {
    tokens = topLevelConstants(source).find((item) => item.name === name)?.initializer ?? [];
    if (tokens[0]?.text === 'async') {
      tokens = tokens.slice(1);
    }
  } else {
    tokens = source.tokens.slice(declaration + 1).slice(1);
  }
  if (tokens[0]?.text !== '(') {
    return undefined;
  }
  return tokens.slice(1, closingToken(tokens, 0));
}

/** defineConfig、defineModel 的第一个对象实参在调用词法单元中的位置。 */
export const CALL_OBJECT_INDEX = 2;
/** 从属性名越过冒号到属性值。 */
export const AFTER_PROPERTY_COLON = 2;

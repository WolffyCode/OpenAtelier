import { dirname, normalize } from 'node:path';
import {
  closingToken,
  topLevelTokenIndices,
  problemAt,
  type PluginProblem,
  type PluginSource,
  type SourceToken,
} from './plugin-source.ts';

const VALUE_OFFSET = 2;
const OBJECT_CONTENT_OFFSET = 3;

interface Binding {
  readonly name: string;
  readonly local: string;
  readonly module?: string;
}

function bindingsAt(source: PluginSource, start: number): Binding[] {
  const { tokens } = source;
  if (tokens[start + 1]?.text === 'const') {
    const name = tokens[start + VALUE_OFFSET]?.text ?? '';
    return [{ name, local: name }];
  }
  if (tokens[start + 1]?.text !== '{') {
    return [];
  }
  const end = closingToken(tokens, start + 1);
  const module = tokens[end + 1]?.text === 'from' ? tokens[end + VALUE_OFFSET]?.value : undefined;
  const items = tokens
    .slice(start + VALUE_OFFSET, end)
    .map((token) => token.text)
    .join(' ')
    .split(',');
  return items
    .filter((item) => item.trim() !== '')
    .map((item) => {
      const [original = '', alias = original] = item.trim().split(/\s+as\s+/);
      const names = { name: alias, local: original };
      return { ...names, ...(module === undefined ? {} : { module }) };
    });
}

function bindingsOf(source: PluginSource, kind: 'export' | 'import'): Binding[] {
  return topLevelTokenIndices(source.tokens).flatMap((index) =>
    source.tokens[index]?.text === kind ? bindingsAt(source, index) : [],
  );
}

function initializer(source: PluginSource, name: string): readonly SourceToken[] | undefined {
  const indices = topLevelTokenIndices(source.tokens);
  const start = indices.find(
    (index) => source.tokens[index]?.text === 'const' && source.tokens[index + 1]?.text === name,
  );
  if (start === undefined) {
    return undefined;
  }
  const rest = indices.filter((index) => index > start);
  const equals = rest.find(
    (index) => source.tokens[index]?.text === '=' || source.tokens[index]?.text === ';',
  );
  if (equals === undefined || source.tokens[equals]?.text !== '=') {
    return undefined;
  }
  const end =
    rest.find((index) => index > equals && source.tokens[index]?.text === ';') ??
    source.tokens.length;
  return source.tokens.slice(equals + 1, end);
}

interface ConfigLookup {
  readonly sources: readonly PluginSource[];
  readonly sharedRoot: string;
  readonly visited: Set<string>;
}

function localModule(source: PluginSource, module: string, lookup: ConfigLookup): PluginSource {
  const path = normalize(`${dirname(source.path)}/${module}`);
  if (!module.startsWith('.') || !path.startsWith(`${lookup.sharedRoot}/`)) {
    throw new Error('重导出或导入必须来自本插件 src/shared 下的相对路径');
  }
  const target = lookup.sources.find((item) => item.path === path);
  if (target === undefined) {
    throw new Error(`找不到声明文件 ${module}`);
  }
  return target;
}

function configDefinition(
  source: PluginSource,
  name: string,
  lookup: ConfigLookup,
): { source: PluginSource; tokens: readonly SourceToken[] } {
  const key = `${source.path}:${name}`;
  if (lookup.visited.has(key)) {
    throw new Error('config 的导入或重导出成环');
  }
  lookup.visited.add(key);
  const exported = bindingsOf(source, 'export').find((binding) => binding.name === name);
  if (exported?.module !== undefined) {
    return configDefinition(localModule(source, exported.module, lookup), exported.local, lookup);
  }
  const local = exported?.local ?? name;
  const expression = initializer(source, local);
  if (expression !== undefined) {
    return { source, tokens: expression };
  }
  const imported = bindingsOf(source, 'import').find((binding) => binding.name === local);
  if (imported?.module === undefined) {
    throw new Error('config 没有本地 const 定义');
  }
  return configDefinition(localModule(source, imported.module, lookup), imported.local, lookup);
}

function literalValue(tokens: readonly SourceToken[]): string | undefined {
  const first = tokens[0];
  if (first === undefined || !first.isString || first.text.includes('${')) {
    return undefined;
  }
  const tail = tokens
    .slice(1)
    .map((token) => token.text)
    .join(' ');
  return tail === '' || tail === 'as const' ? first.value : undefined;
}

function configObject(tokens: readonly SourceToken[]): readonly SourceToken[] {
  if (tokens[0]?.text !== 'defineConfig' || tokens[1]?.text !== '(' || tokens[2]?.text !== '{') {
    throw new Error('config 不是直接调用 defineConfig 对象字面量');
  }
  const objectEnd = closingToken(tokens, VALUE_OFFSET);
  if (tokens[objectEnd + 1]?.text !== ')' || tokens.length !== objectEnd + VALUE_OFFSET) {
    throw new Error('config 不是直接调用 defineConfig');
  }
  return tokens.slice(OBJECT_CONTENT_OFFSET, objectEnd);
}

function categoryExpression(object: readonly SourceToken[]): readonly SourceToken[] {
  const indices = topLevelTokenIndices(object);
  if (indices.some((index) => object[index]?.text === '...')) {
    throw new Error('defineConfig 顶层不能展开动态属性');
  }
  const categories = indices.filter(
    (index) => object[index]?.value === 'category' && object[index + 1]?.text === ':',
  );
  const category = categories[0];
  if (category === undefined || categories.length !== 1) {
    throw new Error('defineConfig 顶层必须有唯一的 category');
  }
  const end =
    indices.find((index) => index > category && object[index]?.text === ',') ?? object.length;
  return object.slice(category + VALUE_OFFSET, end);
}

function categoryValue(definition: {
  source: PluginSource;
  tokens: readonly SourceToken[];
}): string {
  const expression = categoryExpression(configObject(definition.tokens));
  const direct = literalValue(expression);
  if (direct !== undefined) {
    return direct;
  }
  const constant =
    expression.length === 1 ? initializer(definition.source, expression[0]?.text ?? '') : undefined;
  const value = constant === undefined ? undefined : literalValue(constant);
  if (value === undefined) {
    throw new Error('category 不是字面量或同文件顶层 const 字面量');
  }
  return value;
}

function configCalls(sources: readonly PluginSource[]): PluginSource[] {
  return sources.flatMap((source) =>
    [...source.code.matchAll(/\bdefineConfig\s*\(/g)].map(() => source),
  );
}

export function checkPluginConfig(sources: readonly PluginSource[], id: string): PluginProblem[] {
  const shared = sources.filter((source) => source.path.includes('/src/shared/'));
  const outside = sources.filter((source) => !source.path.includes('/src/shared/'));
  const problems = configCalls(outside).map((source) =>
    problemAt(source, 'config-category', '配置分类只在 src/shared 里声明'),
  );
  const calls = configCalls(shared);
  const entry = shared.find((source) => source.path.endsWith('/shared/index.ts'));
  const hasConfig = shared.some((source) =>
    bindingsOf(source, 'export').some((binding) => binding.name === 'config'),
  );
  if (calls.length === 0 && !hasConfig) {
    return problems;
  }
  if (entry === undefined) {
    return problems;
  }
  if (calls.length > 1) {
    problems.push(problemAt(entry, 'config-category', '一个插件只有一类配置'));
  }
  if (!bindingsOf(entry, 'export').some((binding) => binding.name === 'config')) {
    return [
      ...problems,
      problemAt(entry, 'config-category', 'config 要在 src/shared/index.ts 按名字导出'),
    ];
  }
  try {
    const definition = configDefinition(entry, 'config', {
      sources: shared,
      sharedRoot: dirname(entry.path),
      visited: new Set(),
    });
    if (categoryValue(definition) !== id) {
      problems.push(
        problemAt(definition.source, 'config-category', `配置分类必须是本插件 id ${id}`),
      );
    }
  } catch (error) {
    problems.push(
      problemAt(
        entry,
        'config-category',
        `无法静态核对 config：${String(error)}。在 src/shared 里写 export const config = defineConfig({ category: '${id}', … })`,
      ),
    );
  }
  return problems;
}

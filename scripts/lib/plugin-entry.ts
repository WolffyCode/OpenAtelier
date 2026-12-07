import { PLUGIN_SERVICES, type PluginSide } from '@openatelier/sdk';
import {
  closingToken,
  topLevelTokenIndices,
  problemAt,
  type PluginProblem,
  type PluginSource,
  type SourceToken,
} from './plugin-source.ts';

const INJECT_TAIL_LENGTH = 4;

const ENTRY_EXPORTS = new Set(['inject', 'apply']);

function namesAfterExport(tokens: readonly SourceToken[], start: number): string[] {
  let next = start + 1;
  if (tokens[next]?.text === 'async') {
    next += 1;
  }
  const kind = tokens[next]?.text;
  if (kind === 'default' || kind === '*') {
    return [kind];
  }
  if (kind !== '{') {
    return [tokens[next + 1]?.text ?? ''];
  }
  const end = closingToken(tokens, next);
  return tokens
    .slice(next + 1, end)
    .filter(
      (token, index, items) =>
        token.text !== ',' && (items[index + 1]?.text === ',' || index === items.length - 1),
    )
    .map((token) => token.text);
}

function exportedNames(source: PluginSource): string[] {
  return topLevelTokenIndices(source.tokens).flatMap((index) =>
    source.tokens[index]?.text === 'export' ? namesAfterExport(source.tokens, index) : [],
  );
}

function injectTokens(source: PluginSource): readonly SourceToken[] | undefined {
  const declaration = /\b(?:const|let|var)\s+inject\b[^=;]*=\s*/.exec(source.code);
  if (declaration === null) {
    return undefined;
  }
  const start = source.tokens.findIndex(
    (token) => token.start >= declaration.index + declaration[0].length,
  );
  if (source.tokens[start]?.text !== '[') {
    return undefined;
  }
  const end = closingToken(source.tokens, start);
  const following = source.tokens
    .slice(end + 1, end + INJECT_TAIL_LENGTH)
    .map((token) => token.text)
    .join(' ');
  if (following !== '' && !following.startsWith(';') && !following.startsWith('as const')) {
    return undefined;
  }
  const items = source.tokens.slice(start + 1, end);
  return items.every((token) => token.isString || token.text === ',')
    ? items.filter((token) => token.isString)
    : undefined;
}

function hasSingleParameter(source: PluginSource): boolean {
  const declaration = /\bfunction\s+apply\s*\(|\b(?:const|let)\s+apply\s*=\s*(?:async\s*)?\(/.exec(
    source.code,
  );
  if (declaration === null) {
    return false;
  }
  const start = source.tokens.findIndex(
    (token) => token.start === declaration.index + declaration[0].length - 1,
  );
  const end = closingToken(source.tokens, start);
  return isSingleParameter(source.tokens.slice(start + 1, end));
}

function isSingleParameter(parameters: readonly SourceToken[]): boolean {
  if (parameters.length === 0) {
    return false;
  }
  if (parameters.some((token) => token.text === '...')) {
    return false;
  }
  for (let index = 0; index < parameters.length; index += 1) {
    if (['{', '[', '('].includes(parameters[index]?.text ?? '')) {
      index = closingToken(parameters, index);
    } else if (parameters[index]?.text === ',' && index < parameters.length - 1) {
      return false;
    }
  }
  return true;
}

function usedServices(sources: readonly PluginSource[], side: PluginSide): Set<string> {
  const services = new Set<string>();
  const names = Object.entries(PLUGIN_SERVICES)
    .filter(([, info]) => info.side.some((value) => value === side))
    .map(([name]) => name);
  for (const source of sources) {
    const accesses = [...source.code.matchAll(/\bctx\s*(?:\.|\?\.)\s*(\w+)/g)].map(
      (match) => match[1] ?? '',
    );
    const bindings = [...source.code.matchAll(/\{([^{}]+)\}\s*=\s*ctx\b(?!\s*[.[])/g)].flatMap(
      (match) =>
        (match[1] ?? '').split(',').map((item) => item.trim().split(/\s*[:=]\s*/)[0] ?? ''),
    );
    [...accesses, ...bindings]
      .filter((name) => names.includes(name))
      .forEach((name) => services.add(name));
  }
  return services;
}

export function checkEntry(
  entry: PluginSource,
  sources: readonly PluginSource[],
  side: PluginSide,
): PluginProblem[] {
  const problems: PluginProblem[] = [];
  const names = exportedNames(entry);
  if (
    names.some((name) => !ENTRY_EXPORTS.has(name)) ||
    !['inject', 'apply'].every((name) => names.includes(name))
  ) {
    problems.push(problemAt(entry, 'entry-exports', '入口只能导出 inject、apply，且两项都要有'));
  }
  if (!hasSingleParameter(entry)) {
    problems.push(
      problemAt(entry, 'apply-parameters', 'apply 只收 ctx 一个参数，使用具名函数或箭头函数声明'),
    );
  }
  const declared = injectTokens(entry);
  if (declared === undefined) {
    return [...problems, problemAt(entry, 'inject-literal', 'inject 必须是字符串字面量数组')];
  }
  const used = usedServices(sources, side);
  problems.push(...checkDeclaredServices({ entry, side, used }, declared));
  for (const service of used) {
    if (!declared.some((token) => token.value === service)) {
      problems.push(problemAt(entry, 'inject-missing', `使用了 ${service}，请写进 inject`));
    }
  }
  return problems;
}

function checkDeclaredServices(
  context: { entry: PluginSource; side: PluginSide; used: ReadonlySet<string> },
  declared: readonly SourceToken[],
): PluginProblem[] {
  const { entry, side, used } = context;
  const problems: PluginProblem[] = [];
  for (const token of declared) {
    const service = Object.entries(PLUGIN_SERVICES).find(([name]) => name === token.value)?.[1];
    if (service === undefined || !service.side.some((value) => value === side)) {
      problems.push(
        problemAt(entry, 'inject-unknown', [`这一半不能注入服务 ${token.value}`, token.start]),
      );
    } else if (!used.has(token.value)) {
      problems.push({
        ...problemAt(entry, 'inject-unused', [`声明的服务 ${token.value} 没有使用`, token.start]),
        severity: 'warning',
      });
    }
  }
  return problems;
}

import { isPluginServiceName, PLUGIN_SERVICES, type PluginSide } from '@openatelier/sdk';
import {
  closingToken,
  topLevelTokenIndices,
  topLevelBindings,
  topLevelConstants,
  topLevelParameters,
  problemAt,
  type PluginProblem,
  type PluginSource,
  type SourceToken,
} from './plugin-source.ts';

const ENTRY_EXPORTS = ['inject', 'apply'];

function exportProblems(entry: PluginSource): PluginProblem[] {
  const bindings = topLevelBindings(entry, 'export');
  const extra = bindings
    .filter((binding) => !ENTRY_EXPORTS.includes(binding.name))
    .map((binding) =>
      problemAt(entry, 'entry-exports', [
        `入口不能导出 ${binding.name}，只允许 inject、apply`,
        binding.start,
      ]),
    );
  const missing = ENTRY_EXPORTS.filter(
    (name) => !bindings.some((binding) => binding.name === name),
  ).map((name) => problemAt(entry, 'entry-exports', `入口缺少导出 ${name}`));
  return [...extra, ...missing];
}

function injectTokens(entry: PluginSource): readonly SourceToken[] | undefined {
  const local = topLevelBindings(entry, 'export').find((item) => item.name === 'inject')?.local;
  const initializer = topLevelConstants(entry).find((item) => item.name === local)?.initializer;
  if (initializer?.[0]?.text !== '[') {
    return undefined;
  }
  const end = closingToken(initializer, 0);
  const tail = initializer
    .slice(end + 1)
    .map((token) => token.text)
    .join(' ');
  if (tail !== '' && tail !== 'as const') {
    return undefined;
  }
  const items = initializer.slice(1, end);
  return items.every((token) => token.isString || token.text === ',')
    ? items.filter((token) => token.isString)
    : undefined;
}

function isSingleParameter(parameters: readonly SourceToken[] | undefined): boolean {
  if (parameters === undefined || parameters.length === 0) {
    return false;
  }
  const hasExtraParameter = topLevelTokenIndices(parameters).some(
    (index) =>
      parameters[index]?.text === '...' ||
      (parameters[index]?.text === ',' && index < parameters.length - 1),
  );
  return !hasExtraParameter;
}

function serviceUsages(source: PluginSource): { name: string; at: number }[] {
  const accesses = [...source.code.matchAll(/\bctx\s*(?:\.|\?\.)\s*(\w+)/g)].map((match) => ({
    name: match[1] ?? '',
    at: match.index,
  }));
  const bindings = [...source.code.matchAll(/\{([^{}]+)\}\s*=\s*ctx\b(?!\s*[.[])/g)].flatMap(
    (match) =>
      (match[1] ?? '')
        .split(',')
        .map((item) => ({ name: item.trim().split(/\s*[:=]\s*/)[0] ?? '', at: match.index })),
  );
  return [...accesses, ...bindings];
}

function usedServices(sources: readonly PluginSource[], side: PluginSide): Map<string, string> {
  const services = new Map<string, string>();
  for (const source of sources) {
    for (const { name, at } of serviceUsages(source)) {
      if (
        !isPluginServiceName(name) ||
        !PLUGIN_SERVICES[name].side.some((value) => value === side)
      ) {
        continue;
      }
      if (!services.has(name)) {
        services.set(name, `${source.path}:${source.content.slice(0, at).split('\n').length}`);
      }
    }
  }
  return services;
}

export function checkEntry(
  entry: PluginSource,
  sources: readonly PluginSource[],
  side: PluginSide,
): PluginProblem[] {
  const problems = exportProblems(entry);
  const applyAt = exportPosition(entry, 'apply');
  if (!isSingleParameter(topLevelParameters(entry, 'apply'))) {
    problems.push(
      problemAt(entry, 'apply-parameters', [
        'apply 只收一个参数，使用顶层函数或 const 箭头函数',
        applyAt,
      ]),
    );
  }
  const injectAt = exportPosition(entry, 'inject');
  const declared = injectTokens(entry);
  if (declared === undefined) {
    return [
      ...problems,
      problemAt(entry, 'inject-literal', ['inject 必须是字符串字面量数组', injectAt]),
    ];
  }
  const used = usedServices(sources, side);
  problems.push(
    ...declared.flatMap((token): PluginProblem[] => {
      if (
        !isPluginServiceName(token.value) ||
        !PLUGIN_SERVICES[token.value].side.some((value) => value === side)
      ) {
        return [
          problemAt(entry, 'inject-unknown', [`这一半不能注入服务 ${token.value}`, token.start]),
        ];
      }
      if (!used.has(token.value)) {
        return [
          {
            ...problemAt(entry, 'inject-unused', [
              `声明的服务 ${token.value} 没有使用`,
              token.start,
            ]),
            severity: 'warning',
          },
        ];
      }
      return [];
    }),
  );
  for (const [service, location] of used) {
    if (!declared.some((token) => token.value === service)) {
      problems.push(
        problemAt(entry, 'inject-missing', [
          `${location} 使用了 ${service}，请写进 inject`,
          injectAt,
        ]),
      );
    }
  }
  return problems;
}

function exportPosition(entry: PluginSource, name: string): number {
  return topLevelBindings(entry, 'export').find((binding) => binding.name === name)?.start ?? 0;
}

import { problemAt, type PluginProblem, type PluginSource } from './plugin-source.ts';

const BEFORE_COMPUTED_PROPERTY = 2;

const FORBIDDEN_ACCESS = [
  {
    rule: 'storage',
    pattern: /\b(?:localStorage|sessionStorage|indexedDB)\b/g,
    message: '存储走 ctx.state、配置或模型 persisted',
  },
  {
    rule: 'clipboard',
    pattern: /\bnavigator\s*\??\.\s*clipboard\b/g,
    message: '剪贴板应走平台能力；现存调用按基线迁移',
  },
  {
    rule: 'platform',
    pattern: /\bnavigator\s*\??\.\s*(?:platform|userAgent)\b/g,
    message: '应用信息走 ctx.app，平台差别走平台接口',
  },
  {
    rule: 'entry-global',
    pattern: /\bglobalThis\s*\??\.\s*openatelier\w*\b/g,
    message: '插件不能读取入口留下的全局',
  },
] as const;

function accessProblems(source: PluginSource): PluginProblem[] {
  const problems = FORBIDDEN_ACCESS.flatMap(({ rule, pattern, message }) =>
    [...source.code.matchAll(pattern)].map((match) =>
      problemAt(source, rule, [message, match.index]),
    ),
  );
  // 方括号的静态属性和点访问是同一种能力，不给换写法留出口。
  for (const [index, token] of source.tokens.entries()) {
    if (!token.isString || source.tokens[index - 1]?.text !== '[') {
      continue;
    }
    const owner = source.tokens[index - BEFORE_COMPUTED_PROPERTY]?.text;
    const access = `${owner ?? ''}.${token.value}`;
    for (const { rule, pattern, message } of FORBIDDEN_ACCESS) {
      if (new RegExp(pattern.source).test(access)) {
        problems.push(problemAt(source, rule, [message, token.start]));
      }
    }
  }
  return problems;
}

/**
 * 插件源码的规矩：不直接碰存储、剪贴板、平台信息、入口的全局。能 import 什么由 `check:deps` 管，组件类型、登记由打包时的
 * 记录核（需求 0241、0243）。
 */
export function checkPluginSource(source: PluginSource): PluginProblem[] {
  return accessProblems(source);
}

export function checkPublicSource(
  source: PluginSource,
  pluginIds: readonly string[],
): PluginProblem[] {
  return source.tokens
    .filter(
      (token) =>
        token.isString &&
        (token.value.startsWith('@openatelier/plugin-') ||
          pluginIds.some((id) => token.value === id || token.value.startsWith(`${id}/`))),
    )
    .map((token) =>
      problemAt(source, 'public-plugin', [`公共层不能认识具体插件 ${token.value}`, token.start]),
    );
}

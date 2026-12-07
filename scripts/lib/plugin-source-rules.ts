import { contributionIdsOf, isTypeId, type PluginManifest } from '@openatelier/sdk';
import {
  closingToken,
  topLevelTokenIndices,
  problemAt,
  type PluginProblem,
  type PluginSource,
} from './plugin-source.ts';

const BEFORE_COMPUTED_PROPERTY = 2;
const BEFORE_CALL_ARGUMENT = 2;
const BEFORE_PROPERTY_VALUE = 2;
const CALL_OBJECT_INDEX = 2;
const AFTER_PROPERTY_COLON = 2;
const PACKAGE_SEGMENTS = 2;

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

function importProblems(source: PluginSource, publicImports: ReadonlySet<string>): PluginProblem[] {
  return source.tokens
    .filter(
      (token, index) =>
        token.isString &&
        token.value.startsWith('@openatelier/') &&
        isModuleSpecifier(source, index),
    )
    .filter(
      (token) =>
        token.value.split('/').length > PACKAGE_SEGMENTS && !publicImports.has(token.value),
    )
    .map((token) =>
      problemAt(source, 'deep-import', [
        `不要深路径导入 ${token.value}，使用包的公开 exports`,
        token.start,
      ]),
    );
}

function componentProblems(source: PluginSource, manifest: PluginManifest): PluginProblem[] {
  const declared = contributionIdsOf(manifest, 'components');
  const modelTypes = modelTypePositions(source);
  return source.tokens.flatMap((token, index) => {
    const isType =
      source.tokens[index - 1]?.text === ':' &&
      source.tokens[index - BEFORE_PROPERTY_VALUE]?.value === 'type';
    if (!token.isString || !isType || (!isTypeId(token.value) && !modelTypes.has(token.start))) {
      return [];
    }
    if (token.value.startsWith(`${manifest.id}/`) && declared.includes(token.value)) {
      return [];
    }
    return [
      problemAt(source, 'component-type', [
        `组件类型 ${token.value} 必须以 ${manifest.id}/ 开头并列入清单`,
        token.start,
      ]),
    ];
  });
}

export function checkPluginSource(
  source: PluginSource,
  manifest: PluginManifest,
  publicImports: ReadonlySet<string>,
): PluginProblem[] {
  return [
    ...accessProblems(source),
    ...importProblems(source, publicImports),
    ...componentProblems(source, manifest),
  ];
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

function isModuleSpecifier(source: PluginSource, index: number): boolean {
  const previous = source.tokens[index - 1]?.text;
  if (previous === 'from' || previous === 'import') {
    return true;
  }
  const caller = source.tokens[index - BEFORE_CALL_ARGUMENT]?.text;
  return previous === '(' && (caller === 'import' || caller === 'require');
}

function modelTypePositions(source: PluginSource): Set<number> {
  const positions = new Set<number>();
  for (const [index, token] of source.tokens.entries()) {
    if (token.text !== 'defineModel' || source.tokens[index + 1]?.text !== '(') {
      continue;
    }
    const start = index + CALL_OBJECT_INDEX;
    if (source.tokens[start]?.text !== '{') {
      continue;
    }
    const object = source.tokens.slice(start + 1, closingToken(source.tokens, start));
    for (const key of topLevelTokenIndices(object).filter(
      (position) => object[position]?.value === 'type',
    )) {
      const value = object[key + AFTER_PROPERTY_COLON];
      if (value !== undefined) {
        positions.add(value.start);
      }
    }
  }
  return positions;
}

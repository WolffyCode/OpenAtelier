import { contributionIdsOf, isTypeId, type PluginManifest } from '@openatelier/sdk';
import {
  closingToken,
  CALL_OBJECT_INDEX,
  AFTER_PROPERTY_COLON,
  topLevelTokenIndices,
  problemAt,
  type PluginProblem,
  type PluginSource,
} from './plugin-source.ts';

const BEFORE_COMPUTED_PROPERTY = 2;
const BEFORE_CALL_ARGUMENT = 2;
const BEFORE_PROPERTY_VALUE = 2;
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

const MIGRATIONS_DIRECTORY = 'migrations';
// 说明符指着 migrations 目录的入口：目录本身或它的 index，带不带 .ts 都算
const MIGRATIONS_ENTRY = /(?:^|\/)migrations(?:\/index(?:\.ts)?)?$/;
const INTO_MIGRATIONS = /(?:^|\/)migrations\//;

/**
 * 数据迁移是写给某一版旧数据的历史记录，天生要写出那一版前后的插件 id，运行时不按它们分支（设计 P88）：
 * 只有 `packages/<包>/src/` 下名叫 migrations 的目录（含子目录）这样认，`apps` 不算。
 */
function isDataMigration(path: string): boolean {
  const [parent, , sourceRoot, ...rest] = path.split('/');
  const directories = rest.slice(0, -1);
  return (
    parent === 'packages' && sourceRoot === 'src' && directories.includes(MIGRATIONS_DIRECTORY)
  );
}

/** 迁移目录外面只能 import 它的入口：步骤文件里的 id 不能被运行时拿去分支。 */
function migrationImportProblems(source: PluginSource): PluginProblem[] {
  if (isDataMigration(source.path)) {
    return [];
  }
  return source.tokens
    .filter(
      (token, index) =>
        token.isString &&
        isModuleSpecifier(source, index) &&
        INTO_MIGRATIONS.test(token.value) &&
        !MIGRATIONS_ENTRY.test(token.value),
    )
    .map((token) =>
      problemAt(source, 'migration-import', [
        `只能 import migrations 目录的入口，不能 import 某一步 ${token.value}`,
        token.start,
      ]),
    );
}

function isPluginName(value: string, pluginIds: readonly string[]): boolean {
  return pluginIds.some((id) => value === id || value.startsWith(`${id}/`));
}

export function checkPublicSource(
  source: PluginSource,
  pluginIds: readonly string[],
): PluginProblem[] {
  const isMigration = isDataMigration(source.path);
  const pluginProblems = source.tokens
    .filter(
      (token) =>
        token.isString &&
        (token.value.startsWith('@openatelier/plugin-') ||
          (!isMigration && isPluginName(token.value, pluginIds))),
    )
    .map((token) =>
      problemAt(source, 'public-plugin', [`公共层不能认识具体插件 ${token.value}`, token.start]),
    );
  return [...pluginProblems, ...migrationImportProblems(source)];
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

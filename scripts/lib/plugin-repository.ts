import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { SOURCE_MANIFEST_FORMAT, sourceManifestSchema } from '@openatelier/sdk';
import { packageScriptProblemsOf } from '../plugins/plugin-directory.ts';
import { isPendingPath } from './pending-plugins.ts';
import { checkPluginSource, checkPublicSource } from './plugin-source-rules.ts';
import {
  isProductSource,
  problemAt,
  readSource,
  type PluginProblem,
  type PluginSource,
} from './plugin-source.ts';

const PLUGIN_ROOTS = ['plugins', 'tests/fixtures/plugins'];
function directories(root: string, parent: string): string[] {
  if (!existsSync(join(root, parent))) {
    return [];
  }
  return readdirSync(join(root, parent), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${parent}/${entry.name}`);
}

function sourceFiles(root: string, directory: string): PluginSource[] {
  if (!existsSync(join(root, directory))) {
    return [];
  }
  return readdirSync(join(root, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
    .filter(isProductSource)
    .map((path) => readSource(path, readFileSync(join(root, path), 'utf8')));
}

function jsonAt(root: string, path: string): unknown {
  return JSON.parse(readFileSync(join(root, path), 'utf8'));
}

function fieldPosition(source: PluginSource, field: string): number {
  const topField = field.split('.')[0];
  return source.tokens.find((token) => token.isString && token.value === topField)?.start ?? 0;
}

function formatVersionAt(root: string, directory: string): unknown {
  try {
    const raw = jsonAt(root, `${directory}/plugin.json`);
    return typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'formatVersion') : undefined;
  } catch {
    // 读不出、不是 JSON：当成不是第 2 版，由「名单外的第 1 版」报出来
    return undefined;
  }
}

/**
 * 第 2 版的源清单（需求 0243）：按 protocol 的 `sourceManifestSchema` 核，目录名要是 id 的名字段。官方身份按签名算，入口由
 * `package.json` 的 `exports` 定、登记由打包时的记录核（K2），这里不管。
 */
function secondFormatAt(
  root: string,
  directory: string,
): { id: string | undefined; problems: PluginProblem[] } {
  const path = `${directory}/plugin.json`;
  const source = readSource(path, readFileSync(join(root, path), 'utf8'));
  const parsed = sourceManifestSchema.safeParse(JSON.parse(source.content));
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) =>
      problemAt(source, 'manifest', [
        `${issue.path.join('.') || '(根)'}：${issue.message}`,
        fieldPosition(source, String(issue.path[0] ?? 'formatVersion')),
      ]),
    );
    return { id: undefined, problems };
  }
  const { id } = parsed.data;
  const isNamedAfterId = id.slice(id.indexOf('.') + 1) === basename(directory);
  const problems = isNamedAfterId
    ? []
    : [
        problemAt(source, 'directory-id', [
          '目录名必须是插件 id 的名字段',
          fieldPosition(source, 'id'),
        ]),
      ];
  return { id, problems };
}

// 包声明：不写版本（版本只在 plugin.json）、不许有 scripts（规则跟打包共用一份，需求 0247）
function checkPackage(root: string, directory: string): PluginProblem[] {
  const source = readSource(`${directory}/package.json`, '');
  try {
    const raw = jsonAt(root, source.path);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new Error('包声明要是对象');
    }
    const problems = packageScriptProblemsOf(join(root, directory)).map((message) =>
      problemAt(source, 'package-scripts', [message, fieldPosition(source, 'scripts')]),
    );
    if (Object.hasOwn(raw, 'version')) {
      problems.push(
        problemAt(
          source,
          'package-version',
          '版本只写在 plugin.json，删掉 package.json 的 version',
        ),
      );
    }
    return problems;
  } catch (error) {
    return [
      problemAt(
        source,
        'package',
        `包声明读不出来：${error instanceof Error ? error.message : String(error)}`,
      ),
    ];
  }
}

/**
 * 仓库里插件的合规问题（需求 0106、0243、0242）：`plugins/`、`tests/fixtures/plugins/` 下的目录按第 2 版源清单核，源码按
 * 插件的源码规则核；待改造名单里的插件冻结着，不核，只记下 id（公共层照样不许认识它们）；名单外还是第 1 版（或者清单读
 * 不出来）的直接报错。`packages/`、`apps/` 的源码不许写死插件 id。
 */
export function scanPlugins(
  root: string,
  repositoryFiles: readonly string[],
  pendingPaths: readonly string[],
): PluginProblem[] {
  const problems: PluginProblem[] = [];
  const ids: string[] = [];
  for (const directory of PLUGIN_ROOTS.flatMap((parent) => directories(root, parent))) {
    const hasRepositoryFiles = repositoryFiles.some((path) => path.startsWith(`${directory}/`));
    if (!hasRepositoryFiles) {
      continue;
    }
    if (isPendingPath(directory, pendingPaths)) {
      ids.push(...pendingIdOf(root, directory));
      continue;
    }
    if (formatVersionAt(root, directory) !== SOURCE_MANIFEST_FORMAT) {
      problems.push(firstFormatProblem(directory));
      continue;
    }
    const second = secondFormatAt(root, directory);
    problems.push(...second.problems, ...checkPackage(root, directory));
    if (second.id === undefined) {
      continue;
    }
    problems.push(...duplicateIdProblems(directory, second.id, ids));
    ids.push(second.id);
    const sources = sourceFiles(root, `${directory}/src`);
    problems.push(...sources.flatMap((source) => checkPluginSource(source)));
  }
  for (const directory of ['packages', 'apps'].flatMap((parent) => directories(root, parent))) {
    if (directory === 'packages/testkit') {
      continue;
    }
    problems.push(
      ...sourceFiles(root, `${directory}/src`).flatMap((source) => checkPublicSource(source, ids)),
    );
  }
  return problems;
}

// 冻结的插件不按哪一版核，只取清单里的 id；读不出就不记（它在名单里，改不了，也就不会变坏）
function pendingIdOf(root: string, directory: string): string[] {
  const raw = jsonAt(root, `${directory}/plugin.json`);
  const id: unknown = typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'id') : undefined;
  return typeof id === 'string' ? [id] : [];
}

function firstFormatProblem(directory: string): PluginProblem {
  return problemAt(readSource(`${directory}/plugin.json`, ''), 'first-format', [
    `只有待改造名单（scripts/lib/pending-plugins.ts）里的插件还能是第 1 版清单；照第 2 版写（formatVersion: ${String(SOURCE_MANIFEST_FORMAT)}）`,
    0,
  ]);
}

function duplicateIdProblems(
  directory: string,
  id: string,
  seenIds: readonly string[],
): PluginProblem[] {
  return seenIds.includes(id)
    ? [problemAt(readSource(`${directory}/plugin.json`, ''), 'duplicate-id', '插件 id 不能重复')]
    : [];
}

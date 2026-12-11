import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  apiCompatibilityOf,
  bundledPluginsSchema,
  isReservedPluginId,
  readPluginManifest,
  SOURCE_MANIFEST_FORMAT,
  sourceManifestSchema,
  type PluginManifest,
} from '@openatelier/sdk';
import { checkPluginConfig } from './plugin-config.ts';
import { checkEntry } from './plugin-entry.ts';
import { checkPluginSource, checkPublicSource } from './plugin-source-rules.ts';
import {
  isProductSource,
  problemAt,
  readSource,
  type PluginProblem,
  type PluginSource,
} from './plugin-source.ts';

const PLUGIN_ROOTS = ['plugins', 'tests/fixtures/plugins'];
const API_PACKAGES = ['sdk', 'ui', 'testkit'];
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

function manifestAt(
  root: string,
  directory: string,
): { manifest: PluginManifest | undefined; problems: PluginProblem[] } {
  const path = `${directory}/plugin.json`;
  let source = readSource(path, '');
  try {
    source = readSource(path, readFileSync(join(root, path), 'utf8'));
    const reading = readPluginManifest(JSON.parse(source.content));
    const problems = reading.diagnostics.map((diagnostic) =>
      problemAt(source, 'manifest', [
        `${diagnostic.code} ${JSON.stringify(diagnostic.params ?? {})}`,
        fieldPosition(source, String(diagnostic.params?.['field'] ?? 'formatVersion')),
      ]),
    );
    if (!reading.ok) {
      return { manifest: undefined, problems };
    }
    const manifest = reading.manifest;
    if (manifest.id.slice(manifest.id.indexOf('.') + 1) !== basename(directory)) {
      problems.push(
        problemAt(source, 'directory-id', [
          '目录名必须是插件 id 的名字段',
          fieldPosition(source, 'id'),
        ]),
      );
    }
    // 第一次送 beta 的发版需求升版本时，同时替换这条仓库起始版本约束。
    if (manifest.version !== '0.0.0') {
      problems.push(
        problemAt(source, 'initial-version', [
          '第一次送 beta 前版本必须为 0.0.0',
          fieldPosition(source, 'version'),
        ]),
      );
    }
    const compatibility = apiCompatibilityOf({ required: manifest.engines.api });
    if (compatibility !== null) {
      problems.push(
        problemAt(source, 'manifest', [compatibility.code, fieldPosition(source, 'engines')]),
      );
    }
    return { manifest, problems };
  } catch (error) {
    return {
      manifest: undefined,
      problems: [
        problemAt(
          source,
          'manifest',
          `清单读不出来：${error instanceof Error ? error.message : String(error)}`,
        ),
      ],
    };
  }
}

function formatVersionAt(root: string, directory: string): unknown {
  try {
    const raw = jsonAt(root, `${directory}/plugin.json`);
    return typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'formatVersion') : undefined;
  } catch {
    // 读不出、不是 JSON：交给第 1 版的读法照旧报「清单读不出来」
    return undefined;
  }
}

/**
 * 第 2 版的源清单（需求 0243）：按 protocol 的 `sourceManifestSchema` 核，目录名照旧要是 id 的名字段。第 1 版才有的规矩
 * （起始版本 0.0.0、`engines`、官方命名空间只给出厂清单、两半的入口写法）不套在它上面：第 2 版没有这些字段，官方身份按
 * 签名算，入口由 `package.json` 的 `exports` 定，打包时（K2）再细核。待改造插件的名单、「名单外的第 1 版就失败」归 K3。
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

function checkPackage(root: string, directory: string): PluginProblem[] {
  const source = readSource(`${directory}/package.json`, '');
  try {
    const raw = jsonAt(root, source.path);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new Error('包声明要是对象');
    }
    return Object.hasOwn(raw, 'version')
      ? [
          problemAt(
            source,
            'package-version',
            '版本只写在 plugin.json，删掉 package.json 的 version',
          ),
        ]
      : [];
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

function publicImportsOf(root: string): Set<string> {
  const imports = new Set<string>();
  for (const name of API_PACKAGES) {
    const path = `packages/${name}/package.json`;
    if (!existsSync(join(root, path))) {
      continue;
    }
    const raw = jsonAt(root, path);
    if (typeof raw !== 'object' || raw === null || !('exports' in raw)) {
      continue;
    }
    if (typeof raw.exports !== 'object' || raw.exports === null) {
      continue;
    }
    for (const key of Object.keys(raw.exports)) {
      imports.add(`@openatelier/${name}${key === '.' ? '' : key.slice(1)}`);
    }
  }
  return imports;
}

function checkHalves(
  root: string,
  directory: string,
  sources: readonly PluginSource[],
): PluginProblem[] {
  const problems: PluginProblem[] = [];
  for (const side of ['client', 'host', 'shared'] as const) {
    const path = `${directory}/src/${side}`;
    if (!existsSync(join(root, path))) {
      continue;
    }
    const entry = sources.find((source) => source.path === `${path}/index.ts`);
    if (entry === undefined) {
      problems.push(
        problemAt(
          readSource(`${path}/index.ts`, ''),
          'entry-missing',
          '存在这一半目录就必须有 index.ts 入口',
        ),
      );
    } else if (side !== 'shared') {
      problems.push(
        ...checkEntry(
          entry,
          sources.filter((source) => source.path.startsWith(`${path}/`)),
          side,
        ),
      );
    }
  }
  return problems;
}

export function scanPlugins(root: string, repositoryFiles: readonly string[]): PluginProblem[] {
  const problems: PluginProblem[] = [];
  const bundled = bundledPluginsSchema.parse(jsonAt(root, 'plugins/bundled.json'));
  const officialIds = new Set(bundled.plugins.map((plugin) => plugin.id));
  const ids: string[] = [];
  const manifests = new Map<string, PluginManifest>();
  const publicImports = publicImportsOf(root);
  for (const directory of PLUGIN_ROOTS.flatMap((parent) => directories(root, parent))) {
    const hasRepositoryFiles = repositoryFiles.some((path) => path.startsWith(`${directory}/`));
    if (!hasRepositoryFiles) {
      continue;
    }
    if (formatVersionAt(root, directory) === SOURCE_MANIFEST_FORMAT) {
      problems.push(...scanSecondFormat(root, directory, ids));
      continue;
    }
    const reading = manifestAt(root, directory);
    problems.push(...reading.problems);
    const manifest = reading.manifest;
    problems.push(...checkPackage(root, directory));
    if (manifest === undefined) {
      continue;
    }
    problems.push(...duplicateIdProblems(directory, manifest.id, ids));
    ids.push(manifest.id);
    manifests.set(directory, manifest);
    const isUnauthorizedOfficial =
      isReservedPluginId(manifest.id) &&
      (!officialIds.has(manifest.id) || !directory.startsWith('plugins/'));
    if (isUnauthorizedOfficial) {
      problems.push(
        problemAt(
          readSource(`${directory}/plugin.json`, ''),
          'reserved-namespace',
          '官方命名空间只给出厂清单里的插件',
        ),
      );
    }
    const sources = sourceFiles(root, `${directory}/src`);
    problems.push(...checkHalves(root, directory, sources));
    problems.push(
      ...sources.flatMap((source) => checkPluginSource(source, manifest, publicImports)),
    );
    problems.push(...checkPluginConfig(sources, manifest.id));
  }
  problems.push(...bundledProblems(root, officialIds, manifests));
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

// 第 2 版的插件目录：核源清单和 package.json，id 记进 ids（查重名、查公共代码里有没有写死插件 id 都要它）
function scanSecondFormat(root: string, directory: string, ids: string[]): PluginProblem[] {
  const second = secondFormatAt(root, directory);
  const problems = [...second.problems, ...checkPackage(root, directory)];
  if (second.id !== undefined) {
    problems.push(...duplicateIdProblems(directory, second.id, ids));
    ids.push(second.id);
  }
  return problems;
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

function bundledProblems(
  root: string,
  officialIds: ReadonlySet<string>,
  manifests: ReadonlyMap<string, PluginManifest>,
): PluginProblem[] {
  const problems: PluginProblem[] = [];
  const bundledSource = readSource(
    'plugins/bundled.json',
    readFileSync(join(root, 'plugins/bundled.json'), 'utf8'),
  );
  for (const id of officialIds) {
    const directory = `plugins/${id.slice(id.indexOf('.') + 1)}`;
    if (manifests.get(directory)?.id !== id) {
      const at = bundledSource.tokens.find((token) => token.value === id)?.start ?? 0;
      problems.push(
        problemAt(bundledSource, 'bundled-plugin', [
          `出厂插件 ${id} 必须对应 ${directory}/plugin.json 中同一 id`,
          at,
        ]),
      );
    }
  }
  return problems;
}

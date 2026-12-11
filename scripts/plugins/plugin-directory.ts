/**
 * 仓库里一个第 2 版插件的目录（需求 0241）：源清单 `plugin.json`，`package.json` 的 `exports` 定入口——`.` 是前端部分、
 * `./host` 是后台部分、`./shared` 是 `shared.js`（只许声明）。有哪个入口就有哪一部分。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from '@openatelier/sdk';

/** 插件的三个入口，绝对路径；没有那一部分就没有那一项。 */
export interface PluginEntries {
  readonly page?: string;
  readonly host?: string;
  readonly shared?: string;
}

/** 仓库里一个插件的目录：在哪、原始的源清单、入口。 */
export interface PluginDirectory {
  readonly directory: string;
  readonly rawManifest: unknown;
  readonly entries: PluginEntries;
}

const SOURCE_MANIFEST_FILE = 'plugin.json';
const PACKAGE_FILE = 'package.json';
const PLUGINS_DIRECTORY = 'plugins';
const ENTRY_EXPORTS = { page: '.', host: './host', shared: './shared' } as const;

const packageSchema = z.object({ exports: z.record(z.string(), z.unknown()).optional() });

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function entryPathOf(
  directory: string,
  exports: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const target = exports[key];
  if (target === undefined) {
    return undefined;
  }
  if (typeof target !== 'string') {
    throw new Error(`${PACKAGE_FILE} 的 exports["${key}"] 要直接写入口文件的相对路径`);
  }
  return resolve(directory, target);
}

/**
 * 读一个插件目录：源清单原样读出来（打包检查另核），入口按 `package.json` 的 `exports` 找。
 * @throws 没有 `plugin.json`、`package.json`，或者它们不是 JSON、`exports` 写法不对时
 */
export function readPluginDirectory(directory: string): PluginDirectory {
  const absolute = resolve(directory);
  const packageJson = packageSchema.parse(readJson(join(absolute, PACKAGE_FILE)));
  const exports = packageJson.exports ?? {};
  const page = entryPathOf(absolute, exports, ENTRY_EXPORTS.page);
  const host = entryPathOf(absolute, exports, ENTRY_EXPORTS.host);
  const shared = entryPathOf(absolute, exports, ENTRY_EXPORTS.shared);
  const entries: PluginEntries = {
    ...(page === undefined ? {} : { page }),
    ...(host === undefined ? {} : { host }),
    ...(shared === undefined ? {} : { shared }),
  };
  return {
    directory: absolute,
    rawManifest: readJson(join(absolute, SOURCE_MANIFEST_FILE)),
    entries,
  };
}

function manifestIdOf(directory: string): string | undefined {
  const manifestPath = join(directory, SOURCE_MANIFEST_FILE);
  if (!existsSync(manifestPath)) {
    return undefined;
  }
  const parsed = z.object({ id: z.string() }).safeParse(readJson(manifestPath));
  return parsed.success ? parsed.data.id : undefined;
}

/** 仓库 `plugins/` 下的一个插件：目录（相对仓库根，用 `/`）和源清单里的 id。 */
export interface RepositoryPlugin {
  readonly root: string;
  readonly id: string;
}

/** 仓库 `plugins/` 下全部有源清单、读得出 id 的插件，按目录名排；没有 `plugins/` 是空的。 */
export function listRepositoryPlugins(repository: string): RepositoryPlugin[] {
  const pluginsRoot = join(repository, PLUGINS_DIRECTORY);
  if (!existsSync(pluginsRoot)) {
    return [];
  }
  return readdirSync(pluginsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()
    .flatMap((name) => {
      const id = manifestIdOf(join(pluginsRoot, name));
      return id === undefined ? [] : [{ root: `${PLUGINS_DIRECTORY}/${name}`, id }];
    });
}

/**
 * 按目录名或插件 id 找仓库 `plugins/` 下的插件目录。
 * @throws 找不到时
 */
export function findPluginDirectory(repository: string, nameOrId: string): string {
  const byName = join(repository, PLUGINS_DIRECTORY, nameOrId);
  if (existsSync(join(byName, SOURCE_MANIFEST_FILE))) {
    return byName;
  }
  const match = listRepositoryPlugins(repository).find((plugin) => plugin.id === nameOrId);
  if (match === undefined) {
    throw new Error(`plugins/ 下没有目录名或 id 是 ${nameOrId} 的插件`);
  }
  return join(repository, ...match.root.split('/'));
}

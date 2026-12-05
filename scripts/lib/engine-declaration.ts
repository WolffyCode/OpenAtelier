/**
 * 内部引擎是谁：引擎插件在自己的 package.json 里声明（`openatelier.engine`），引擎名门禁和依赖边界检查
 * 都从这里读。脚本里不写引擎的名字和包名：规则数据归引擎插件，换引擎只改那一处（需求 0015）。
 */
import { readFileSync } from 'node:fs';

/** 引擎插件声明的内部引擎。 */
export interface EngineDeclaration {
  /** 引擎的名字，全小写；门禁不分大小写地找它。 */
  readonly name: string;
  /** 引擎的 npm 包的 scope，带开头的 `@` 和结尾的 `/`。 */
  readonly packageScope: string;
  /** 引擎插件自己依赖的引擎包。 */
  readonly pluginDependencies: readonly string[];
}

/** 引擎插件的目录，以 / 结尾。 */
export const ENGINE_PLUGIN_DIR = 'plugins/engine/';
/** 引擎插件的包名。 */
export const ENGINE_PLUGIN_PACKAGE = '@openatelier/plugin-engine';

const ENGINE_PLUGIN_MANIFEST = `${ENGINE_PLUGIN_DIR}package.json`;
const ENGINE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PACKAGE_SCOPE_PATTERN = /^@[a-z0-9][a-z0-9._~-]*\/$/;
const DECLARATION_FORMAT =
  'openatelier.engine 要声明 name（引擎的名字，全小写）和 packageScope（引擎包的 scope，形如 @名字/）';

function fieldOf(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  return Object.entries(value).find(([entryKey]) => entryKey === key)?.[1];
}

function dependencyNamesOf(manifest: unknown): string[] {
  return ['dependencies', 'devDependencies'].flatMap((field) => {
    const dependencies = fieldOf(manifest, field);
    const isRecord = typeof dependencies === 'object' && dependencies !== null;
    return isRecord ? Object.keys(dependencies) : [];
  });
}

/**
 * 从引擎插件的 package.json 内容里取出声明；没声明或格式不对就抛错，
 * 免得门禁拿着空名字什么都查不出来、悄悄放过。
 */
export function parseEngineDeclaration(manifest: unknown): EngineDeclaration {
  const engine = fieldOf(fieldOf(manifest, 'openatelier'), 'engine');
  const name = fieldOf(engine, 'name');
  const packageScope = fieldOf(engine, 'packageScope');
  const isNameValid = typeof name === 'string' && ENGINE_NAME_PATTERN.test(name);
  const isScopeValid = typeof packageScope === 'string' && PACKAGE_SCOPE_PATTERN.test(packageScope);
  if (!isNameValid || !isScopeValid) {
    throw new Error(`${ENGINE_PLUGIN_MANIFEST}：${DECLARATION_FORMAT}`);
  }
  return {
    name,
    packageScope,
    pluginDependencies: dependencyNamesOf(manifest).filter((dependencyName) =>
      dependencyName.startsWith(packageScope),
    ),
  };
}

/** 读仓库里引擎插件的声明；要在仓库根目录下运行。 */
export function readEngineDeclaration(): EngineDeclaration {
  return parseEngineDeclaration(JSON.parse(readFileSync(ENGINE_PLUGIN_MANIFEST, 'utf8')));
}

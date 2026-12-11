/**
 * 依赖边界检查：每个包能依赖谁、哪些第三方库只许出现在哪里、哪些版本必须写死。
 * 这里的规则就是 docs/architecture.md「依赖方向」一节的唯一出处，改规则时两边一起改。
 */
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import {
  ENGINE_PLUGIN_PACKAGE,
  readEngineDeclaration,
  type EngineDeclaration,
} from './lib/engine-declaration.ts';

/** 工作区里的一个包，只取检查要用的字段。 */
export interface WorkspacePackage {
  readonly name: string;
  readonly dir: string;
  readonly dependencies: Readonly<Record<string, string>>;
}

/** 包目录里的一个源码文件。 */
export interface SourceFile {
  readonly path: string;
  readonly content: string;
}

const INTERNAL_SCOPE = '@openatelier/';
const VENDORED_PACKAGES: ReadonlySet<string> = new Set([
  'cordis',
  '@cordisjs/loader',
  '@cordisjs/hmr',
  '@cordisjs/fs',
  '@cordisjs/fs-node',
]);
const WORKSPACE_VERSION = 'workspace:*';

const PROTOCOL = '@openatelier/protocol';
const CONFIG = '@openatelier/config';
const SDK = '@openatelier/sdk';
const CLIENT_CORE = '@openatelier/client-core';
const UI = '@openatelier/ui';
const TESTKIT = '@openatelier/testkit';
const WORKBENCH = '@openatelier/workbench';
const HOST_CORE = '@openatelier/host-core';
const WEB = '@openatelier/web';

// 公共核心之间只许往下依赖；卡片和插件只经 sdk、ui、testkit 拿能力
const CORE_PACKAGE_DEPENDENCIES: Readonly<Record<string, readonly string[]>> = {
  [PROTOCOL]: [],
  [CONFIG]: [PROTOCOL],
  [SDK]: [PROTOCOL, CONFIG],
  [CLIENT_CORE]: [PROTOCOL, CONFIG, SDK],
  [UI]: [PROTOCOL, SDK],
  // testkit 只在设置的系统页签的测试里用（需求 0235）：它们照插件的写法测模型
  [WORKBENCH]: [PROTOCOL, CONFIG, SDK, CLIENT_CORE, UI, TESTKIT],
  [TESTKIT]: [PROTOCOL, CONFIG, SDK, CLIENT_CORE],
  [HOST_CORE]: [PROTOCOL, CONFIG, SDK],
};
const PLUGIN_DEPENDENCIES: readonly string[] = [SDK, UI, TESTKIT];
// 示例第三方插件（测试用）跟正式插件守同样的依赖规则
const PLUGIN_DIRECTORIES: readonly string[] = ['plugins/', 'tests/fixtures/plugins/'];
// Mac 客户端要打包浏览器端页面、拉起 host，所以可以依赖这两个入口
const APP_TO_APP_DEPENDENCIES: Readonly<Record<string, readonly string[]>> = {
  '@openatelier/desktop': ['@openatelier/web', '@openatelier/host'],
};
const PACKAGES_ALLOWED_VENDORED: ReadonlySet<string> = new Set([
  SDK,
  CLIENT_CORE,
  TESTKIT,
  HOST_CORE,
]);
// 壳子提供共享模块（需求 0237）：cordis 在共享模块表里，共享入口从壳子解析，壳子得直接依赖它；别的 vendor 包不在表里
const SHARED_VENDORED_MODULE = 'cordis';

/** 这个包能不能直接依赖这个 vendor 包：公共核心里那几个都能，壳子只能依赖共享模块里的 cordis。 */
function mayDependOnVendored(packageName: string, dependencyName: string): boolean {
  if (PACKAGES_ALLOWED_VENDORED.has(packageName)) {
    return true;
  }
  return packageName === WEB && dependencyName === SHARED_VENDORED_MODULE;
}

interface RestrictedDependency {
  readonly matches: (dependencyName: string) => boolean;
  readonly allowedIn: readonly string[];
  readonly reason: string;
}

const ELECTRON_RESTRICTION: RestrictedDependency = {
  matches: (dependencyName) =>
    dependencyName === 'electron' || dependencyName === 'electron-builder',
  allowedIn: ['@openatelier/desktop'],
  reason: 'Electron 只在 Mac 客户端入口里出现',
};

const REACT_FREE_PACKAGES: ReadonlySet<string> = new Set([
  PROTOCOL,
  CONFIG,
  CLIENT_CORE,
  HOST_CORE,
  '@openatelier/host',
  '@openatelier/cli',
  ENGINE_PLUGIN_PACKAGE,
]);
const REACT_PACKAGES: ReadonlySet<string> = new Set(['react', 'react-dom']);
// 升级要专门做一次并跑完对应测试的依赖，版本必须写死：内部引擎的全部包（认 scope），以及这里列的
const PINNED_DEPENDENCIES: ReadonlySet<string> = new Set(['electron']);
const EXACT_VERSION_PATTERN = /^\d+\.\d+\.\d+(-[\w.]+)?$/;
const RELATIVE_IMPORT_PATTERN = /(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;

// 内部引擎的包认 scope，scope 由引擎插件自己声明
function restrictedDependencies(engine: EngineDeclaration): readonly RestrictedDependency[] {
  return [
    {
      matches: (dependencyName) => dependencyName.startsWith(engine.packageScope),
      allowedIn: [ENGINE_PLUGIN_PACKAGE],
      reason: '内部引擎的包只在引擎插件里出现',
    },
    ELECTRON_RESTRICTION,
  ];
}

function allowedInternalDependencies(
  pkg: WorkspacePackage,
  allPackages: readonly WorkspacePackage[],
): readonly string[] {
  const coreRule = CORE_PACKAGE_DEPENDENCIES[pkg.name];
  if (coreRule !== undefined) {
    return coreRule;
  }
  if (PLUGIN_DIRECTORIES.some((directory) => pkg.dir.startsWith(directory))) {
    return PLUGIN_DEPENDENCIES;
  }
  const libraries = allPackages
    .filter((candidate) => !candidate.dir.startsWith('apps/'))
    .map((candidate) => candidate.name);
  return [...libraries, ...(APP_TO_APP_DEPENDENCIES[pkg.name] ?? [])];
}

/** 内部包之间的依赖方向，以及内部依赖一律写 `workspace:*`。 */
export function checkInternalDependencies(
  pkg: WorkspacePackage,
  allPackages: readonly WorkspacePackage[],
): string[] {
  const allowed = new Set(allowedInternalDependencies(pkg, allPackages));
  const violations: string[] = [];
  for (const [dependencyName, version] of Object.entries(pkg.dependencies)) {
    const isInternal = dependencyName.startsWith(INTERNAL_SCOPE);
    const isVendored = VENDORED_PACKAGES.has(dependencyName);
    if (!isInternal && !isVendored) {
      continue;
    }
    if (version !== WORKSPACE_VERSION) {
      violations.push(`${pkg.name}：${dependencyName} 要写成 ${WORKSPACE_VERSION}`);
    }
    if (isInternal && !allowed.has(dependencyName)) {
      violations.push(`${pkg.name} 不能依赖 ${dependencyName}（依赖方向见 docs/architecture.md）`);
    }
    if (isVendored && !mayDependOnVendored(pkg.name, dependencyName)) {
      violations.push(`${pkg.name} 不能直接依赖 ${dependencyName}，要经 @openatelier/sdk 拿`);
    }
  }
  return violations;
}

/** 只许出现在特定包里的第三方依赖，以及必须写死版本的依赖。 */
export function checkThirdPartyDependencies(
  pkg: WorkspacePackage,
  engine: EngineDeclaration,
): string[] {
  const restrictions = restrictedDependencies(engine);
  const violations: string[] = [];
  for (const [dependencyName, version] of Object.entries(pkg.dependencies)) {
    const restriction = restrictions.find((rule) => rule.matches(dependencyName));
    if (restriction !== undefined && !restriction.allowedIn.includes(pkg.name)) {
      violations.push(`${pkg.name} 不能依赖 ${dependencyName}：${restriction.reason}`);
    }
    if (REACT_PACKAGES.has(dependencyName) && REACT_FREE_PACKAGES.has(pkg.name)) {
      violations.push(`${pkg.name} 不能依赖 ${dependencyName}：核心和 host 侧不依赖 React`);
    }
    const mustPinVersion =
      dependencyName.startsWith(engine.packageScope) || PINNED_DEPENDENCIES.has(dependencyName);
    if (mustPinVersion && !EXACT_VERSION_PATTERN.test(version)) {
      violations.push(`${pkg.name}：${dependencyName} 要写死版本，现在是 ${version}`);
    }
  }
  return violations;
}

/** 相对路径的 import 不许跨出自己的包，跨包只能用包名。 */
export function checkRelativeImports(
  pkg: WorkspacePackage,
  files: readonly SourceFile[],
): string[] {
  const packageRoot = resolve(pkg.dir);
  const violations: string[] = [];
  for (const file of files) {
    for (const match of file.content.matchAll(RELATIVE_IMPORT_PATTERN)) {
      const specifier = match[1] ?? '';
      const target = resolve(dirname(resolve(file.path)), specifier);
      const isOutsidePackage = relative(packageRoot, target).startsWith('..');
      if (isOutsidePackage) {
        violations.push(`${file.path}：'${specifier}' 跨出了 ${pkg.dir}，跨包要用包名导入`);
      }
    }
  }
  return violations;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function toRecord(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const entries: [string, unknown][] = Object.entries(value);
  return Object.fromEntries(
    entries.filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

function loadWorkspacePackage(manifestPath: string): WorkspacePackage {
  const manifest = readJson(manifestPath);
  if (typeof manifest !== 'object' || manifest === null) {
    throw new Error(`${manifestPath} 不是 JSON 对象`);
  }
  const name =
    'name' in manifest && typeof manifest.name === 'string' ? manifest.name : manifestPath;
  const dependencies = {
    ...('dependencies' in manifest ? toRecord(manifest.dependencies) : {}),
    ...('devDependencies' in manifest ? toRecord(manifest.devDependencies) : {}),
  };
  return { name, dir: dirname(manifestPath), dependencies };
}

function loadSourceFiles(pkg: WorkspacePackage): SourceFile[] {
  return globSync(join(pkg.dir, '**/*.{ts,tsx}'), { exclude: ['**/node_modules/**'] }).map(
    (path) => ({ path, content: readFileSync(path, 'utf8') }),
  );
}

if (import.meta.main) {
  const engine = readEngineDeclaration();
  const packages = globSync('{apps,packages,plugins,tests/fixtures/plugins}/*/package.json').map(
    loadWorkspacePackage,
  );
  const violations = packages.flatMap((pkg) => [
    ...checkInternalDependencies(pkg, packages),
    ...checkThirdPartyDependencies(pkg, engine),
    ...checkRelativeImports(pkg, loadSourceFiles(pkg)),
  ]);
  if (violations.length > 0) {
    console.error(`依赖边界检查没通过（${violations.length} 处）：`);
    violations.forEach((violation) => console.error(`  ${violation}`));
    process.exit(1);
  }
  console.log(`依赖边界检查通过：${packages.length} 个包`);
}

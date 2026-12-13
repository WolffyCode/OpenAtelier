/**
 * 依赖边界检查：每个包能依赖谁、哪些第三方库只许出现在哪里、哪些版本必须写死。
 * 这里的规则就是 docs/architecture.md「依赖方向」一节的唯一出处，改规则时两边一起改。
 */
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseAst } from 'vite';
import { isPackagedSource } from './plugins/plugin-units.ts';
import { deepSharedImportProblemOf } from './plugins/shared-modules.ts';

/** 工作区里的一个包，只取检查要用的字段。 */
export interface WorkspacePackage {
  readonly name: string;
  readonly dir: string;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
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
  [WORKBENCH]: [PROTOCOL, CONFIG, SDK, CLIENT_CORE, UI],
  // testkit/page 在浏览器单测里起内核页面、装系统插件（需求 0284）：内核页面的夹具在 workbench 的 testing 子路径
  [TESTKIT]: [PROTOCOL, CONFIG, SDK, CLIENT_CORE, WORKBENCH],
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
]);
const REACT_PACKAGES: ReadonlySet<string> = new Set(['react', 'react-dom']);
// 升级要专门做一次并跑完对应测试的依赖，版本必须写死
const PINNED_DEPENDENCIES: ReadonlySet<string> = new Set(['electron']);
const EXACT_VERSION_PATTERN = /^\d+\.\d+\.\d+(-[\w.]+)?$/;
const RELATIVE_IMPORT_PATTERN = /(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
const TYPE_ONLY_REASON = '别的插件的代码只能 import type，运行时经服务中介和扩展点';
/** 来源不是写死的字符串的动态 `import()`：看不出导入的是谁。 */
const UNKNOWN_SOURCE = '（看不出来源的动态 import）';

function isPluginPackage(pkg: WorkspacePackage): boolean {
  return PLUGIN_DIRECTORIES.some((directory) => pkg.dir.startsWith(directory));
}

/** 运行时依赖和开发依赖合在一起：依赖方向、写法、第三方的限制对两者一样。 */
function allDependenciesOf(pkg: WorkspacePackage): Readonly<Record<string, string>> {
  return { ...pkg.dependencies, ...pkg.devDependencies };
}

/** 除了自己以外的插件包名。 */
function otherPluginNames(
  pkg: WorkspacePackage,
  allPackages: readonly WorkspacePackage[],
): ReadonlySet<string> {
  return new Set(
    allPackages
      .filter((candidate) => isPluginPackage(candidate) && candidate.name !== pkg.name)
      .map((candidate) => candidate.name),
  );
}

function allowedInternalDependencies(
  pkg: WorkspacePackage,
  allPackages: readonly WorkspacePackage[],
): readonly string[] {
  const coreRule = CORE_PACKAGE_DEPENDENCIES[pkg.name];
  if (coreRule !== undefined) {
    return coreRule;
  }
  if (isPluginPackage(pkg)) {
    // 别的插件只许写进 devDependencies、只许 import type，由 checkPluginDependencies 和 checkPluginTypeImports 管
    return [...PLUGIN_DEPENDENCIES, ...otherPluginNames(pkg, allPackages)];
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
  for (const [dependencyName, version] of Object.entries(allDependenciesOf(pkg))) {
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

/**
 * 插件依赖别的插件只为 `import type` 它发布的契约（设计第 5.2 节：契约归提供方，使用方只 import type，打包时擦掉），
 * 所以只许写进 devDependencies；运行时一律经服务中介和扩展点。
 */
export function checkPluginDependencies(
  pkg: WorkspacePackage,
  allPackages: readonly WorkspacePackage[],
): string[] {
  if (!isPluginPackage(pkg)) {
    return [];
  }
  const pluginNames = otherPluginNames(pkg, allPackages);
  return Object.keys(pkg.dependencies)
    .filter((dependencyName) => pluginNames.has(dependencyName))
    .map(
      (dependencyName) =>
        `${pkg.name} 只能把 ${dependencyName} 写进 devDependencies：${TYPE_ONLY_REASON}`,
    );
}

/** 只许出现在特定包里的第三方依赖，以及必须写死版本的依赖。 */
export function checkThirdPartyDependencies(pkg: WorkspacePackage): string[] {
  const violations: string[] = [];
  for (const [dependencyName, version] of Object.entries(allDependenciesOf(pkg))) {
    const isRestricted = ELECTRON_RESTRICTION.matches(dependencyName);
    if (isRestricted && !ELECTRON_RESTRICTION.allowedIn.includes(pkg.name)) {
      violations.push(`${pkg.name} 不能依赖 ${dependencyName}：${ELECTRON_RESTRICTION.reason}`);
    }
    if (REACT_PACKAGES.has(dependencyName) && REACT_FREE_PACKAGES.has(pkg.name)) {
      violations.push(`${pkg.name} 不能依赖 ${dependencyName}：核心和 host 侧不依赖 React`);
    }
    const mustPinVersion = PINNED_DEPENDENCIES.has(dependencyName);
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

// 画布还在 workbench 里，搬成插件之前只许经内核服务说话（需求 0273）：画布那几个目录对内核只许 import 取门面的那一行、本机偏好；
// 浮岛里画画布那几格的 slot 文件是画布的代码，也一样查，它另外只许用浮岛的 slot 和样式；到画布插进侧边栏时连同这两个例外一起去掉
// （需求 0276）。测试和测试工具不算
const CANVAS_ROOT = 'packages/workbench/src';
const CANVAS_DIRECTORIES: readonly string[] = ['canvas', 'canvases', 'card', 'drag', 'links'];
const ISLAND_SLOT_FILE = 'island/canvas-island-controls.tsx';
const CANVAS_KERNEL_ENTRIES: ReadonlySet<string> = new Set([
  'shell-service.ts',
  'prefs.ts',
  ISLAND_SLOT_FILE,
]);
const ISLAND_SLOT_EXTRA_ENTRIES: ReadonlySet<string> = new Set([
  'island/island-slot.ts',
  'island/island.module.css',
]);
const TEST_SOURCE_PATTERN = /(\.test\.tsx?|-testing\.tsx?)$/;

function canvasDirectoryOf(path: string): string | undefined {
  const inRoot = relative(resolve(CANVAS_ROOT), resolve(path));
  const [first] = inRoot.split('/');
  return first !== undefined && CANVAS_DIRECTORIES.includes(first) ? first : undefined;
}

function isIslandSlot(path: string): boolean {
  return relative(resolve(CANVAS_ROOT), resolve(path)) === ISLAND_SLOT_FILE;
}

// 这个文件可以 import 什么：画布自己的目录、取门面的那一行和本机偏好；浮岛的 slot 文件另外许它的 slot 和样式
function isAllowedCanvasImport(file: SourceFile, target: string): boolean {
  const inRoot = relative(resolve(CANVAS_ROOT), target);
  const isSlotExtra = isIslandSlot(file.path) && ISLAND_SLOT_EXTRA_ENTRIES.has(inRoot);
  return (
    canvasDirectoryOf(target) !== undefined || CANVAS_KERNEL_ENTRIES.has(inRoot) || isSlotExtra
  );
}

/** 画布那几个目录（不算测试）对内核的 import 只许经内核服务。 */
export function checkCanvasKernelImports(files: readonly SourceFile[]): string[] {
  const violations: string[] = [];
  const canvasFiles = files.filter(
    (file) =>
      (canvasDirectoryOf(file.path) !== undefined || isIslandSlot(file.path)) &&
      !TEST_SOURCE_PATTERN.test(file.path),
  );
  for (const file of canvasFiles) {
    for (const match of file.content.matchAll(RELATIVE_IMPORT_PATTERN)) {
      const specifier = match[1] ?? '';
      const target = resolve(dirname(resolve(file.path)), specifier);
      if (!isAllowedCanvasImport(file, target)) {
        violations.push(
          `${file.path}：'${specifier}' 是内核的东西，画布只经内核服务（useShellService）说话`,
        );
      }
    }
  }
  return violations;
}

// 内核的安全模式页只用内核的东西（需求 0267）：设置、画布、浮岛会坏，救它们的页不能长在它们身上，所以它的目录不许 import 这几块
// （它们以后都是插件）。测试和测试工具不算
const SAFE_MODE_DIRECTORY = 'safe-mode';
const PLUGIN_BOUND_DIRECTORIES: ReadonlySet<string> = new Set([
  ...CANVAS_DIRECTORIES,
  'island',
  'settings',
]);

function workbenchDirectoryOf(path: string): string | undefined {
  const inRoot = relative(resolve(CANVAS_ROOT), resolve(path));
  return inRoot.startsWith('..') ? undefined : inRoot.split('/')[0];
}

/** 安全模式页的目录（不算测试）不许 import 画布、浮岛、设置。 */
export function checkSafeModeImports(files: readonly SourceFile[]): string[] {
  const violations: string[] = [];
  const safeModeFiles = files.filter(
    (file) =>
      workbenchDirectoryOf(file.path) === SAFE_MODE_DIRECTORY &&
      !TEST_SOURCE_PATTERN.test(file.path),
  );
  for (const file of safeModeFiles) {
    for (const match of file.content.matchAll(RELATIVE_IMPORT_PATTERN)) {
      const specifier = match[1] ?? '';
      const target = workbenchDirectoryOf(resolve(dirname(resolve(file.path)), specifier));
      if (target !== undefined && PLUGIN_BOUND_DIRECTORIES.has(target)) {
        violations.push(
          `${file.path}：'${specifier}' 是${target}的代码，安全模式页只用内核的东西（它们坏了还要靠它救）`,
        );
      }
    }
  }
  return violations;
}

// 不带 React 的入口（需求 0288）：Mac 主进程（没有 DOM）也引的文件。所在的包带 React，按包查管不住，所以从入口顺着相对 import
// 走完它拉进来的每个文件：碰到 .tsx、React 或带 React 的内部包就报
const REACT_FREE_ENTRIES: readonly string[] = ['packages/ui/src/app-update/update-text.ts'];
const PACKAGES_WITH_REACT: ReadonlySet<string> = new Set([...REACT_PACKAGES, UI, WORKBENCH]);
const MODULE_IMPORT_PATTERN = /(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
const TSX_EXTENSION = '.tsx';

/** 一个不带 React 的入口拉进来的文件里，哪些带了 React。`files` 里没有这个入口（入口不在这个包里）就不查。 */
function reactInEntry(entry: string, files: ReadonlyMap<string, SourceFile>): string[] {
  const violations: string[] = [];
  const seen = new Set<string>();
  const pending = [resolve(entry)];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    const file = files.get(path);
    if (seen.has(path) || file === undefined) {
      continue;
    }
    seen.add(path);
    if (path.endsWith(TSX_EXTENSION)) {
      violations.push(
        `${entry}：拉进了 ${file.path}（.tsx），这个入口给 Mac 主进程用，不能带 React`,
      );
    }
    for (const match of file.content.matchAll(MODULE_IMPORT_PATTERN)) {
      const specifier = match[1] ?? '';
      if (specifier.startsWith('.')) {
        pending.push(resolve(dirname(path), specifier));
      } else if (isImportOf(specifier, PACKAGES_WITH_REACT)) {
        violations.push(
          `${entry}：${file.path} 引了 '${specifier}'，这个入口给 Mac 主进程用，不能带 React`,
        );
      }
    }
  }
  return violations;
}

/** 不带 React 的入口（{@link REACT_FREE_ENTRIES}）连同它拉进来的文件都不带 React。 */
export function checkReactFreeEntries(
  files: readonly SourceFile[],
  entries: readonly string[] = REACT_FREE_ENTRIES,
): string[] {
  const byPath = new Map(files.map((file) => [resolve(file.path), file]));
  return entries.flatMap((entry) => reactInEntry(entry, byPath));
}

/** 这个模块说明符是不是指向这几个包之一（包名本身或它的子路径）。 */
function isImportOf(specifier: string, packageNames: ReadonlySet<string>): boolean {
  return [...packageNames].some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/** 解析出来的语法树节点：只认 `type` 字段，别的字段按名字取。 */
interface AstNode {
  readonly type: string;
  readonly [field: string]: unknown;
}

function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'type') === 'string'
  );
}

function childrenOf(node: AstNode): AstNode[] {
  return Object.values(node).flatMap((value) => {
    if (Array.isArray(value)) {
      return value.filter(isAstNode);
    }
    return isAstNode(value) ? [value] : [];
  });
}

/** 不带插值的模板字符串的内容；带插值的、不是模板字符串的回 undefined。 */
function plainTemplateOf(node: AstNode): string | undefined {
  const expressions = node['expressions'];
  const quasis = node['quasis'];
  if (!Array.isArray(expressions) || expressions.length > 0 || !Array.isArray(quasis)) {
    return undefined;
  }
  const [quasi]: unknown[] = quasis;
  const value = isAstNode(quasi) ? quasi['value'] : undefined;
  const cooked: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, 'cooked') : undefined;
  return typeof cooked === 'string' ? cooked : undefined;
}

/** 写死的模块地址：字符串字面量，或者不带插值的模板字符串；别的回 undefined。 */
function staticSourceOf(source: unknown): string | undefined {
  if (!isAstNode(source)) {
    return undefined;
  }
  if (source.type === 'Literal') {
    return typeof source['value'] === 'string' ? source['value'] : undefined;
  }
  return source.type === 'TemplateLiteral' ? plainTemplateOf(source) : undefined;
}

// 每种会在运行时导入的节点按值导入算；`import type`、`export type`、类型位置的 `import('…')`（TSImportType）打包时擦掉，不算。
// `import { type X } from` 的 importKind 是 value：仓库开着 verbatimModuleSyntax，这句照样留下导入
const VALUE_IMPORTS: Readonly<Record<string, (node: AstNode) => string | undefined>> = {
  ImportDeclaration: (node) =>
    node['importKind'] === 'type' ? undefined : staticSourceOf(node['source']),
  ExportNamedDeclaration: (node) =>
    node['exportKind'] === 'type' ? undefined : staticSourceOf(node['source']),
  ExportAllDeclaration: (node) =>
    node['exportKind'] === 'type' ? undefined : staticSourceOf(node['source']),
  ImportExpression: (node) => staticSourceOf(node['source']) ?? UNKNOWN_SOURCE,
  TSExternalModuleReference: (node) => staticSourceOf(node['expression']),
};

/** 一个源码文件按值导入的模块地址（解析语法树，注释、字符串里的字样不算）。@throws 解析不了时 */
function valueImportsOf(file: SourceFile): string[] {
  const lang = file.path.endsWith('.tsx') ? 'tsx' : 'ts';
  // 语法树按 ESTree 的形状逐个节点走，不靠解析器的具体类型
  const program: unknown = parseAst(file.content, { lang });
  const pending = isAstNode(program) ? [program] : [];
  const sources: string[] = [];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const source = VALUE_IMPORTS[node.type]?.(node);
    if (source !== undefined) {
      sources.push(source);
    }
    pending.push(...childrenOf(node));
  }
  return sources;
}

/**
 * 插件从别的插件那里只许 `import type` / `export type`：值导入会把别的插件的代码打进来，或者运行时找不到。
 * 看不出来源的动态 import 也不许：核不了它是不是别的插件。
 */
export function checkPluginTypeImports(
  pkg: WorkspacePackage,
  files: readonly SourceFile[],
  allPackages: readonly WorkspacePackage[],
): string[] {
  if (!isPluginPackage(pkg)) {
    return [];
  }
  const pluginNames = otherPluginNames(pkg, allPackages);
  return files.flatMap((file) =>
    valueImportsOf(file)
      .filter((source) => source === UNKNOWN_SOURCE || isImportOf(source, pluginNames))
      .map((source) =>
        source === UNKNOWN_SOURCE
          ? `${file.path}：动态 import 的来源不是写死的地址，核不了是不是别的插件，插件里不许`
          : `${file.path}：'${source}' 是别的插件，${TYPE_ONLY_REASON}`,
      ),
  );
}

/**
 * 插件进包的源文件只按共享模块的名字 import，不许深路径（需求 0288）：打插件包时同一条规矩会拒，这里提前在快检里拦下，不等到
 * 端到端起 host 打包才炸。规矩和打包共用 `scripts/plugins/shared-modules.ts` 那一份；测试、测试帮手不进包，不查。
 */
export function checkPluginSharedImports(
  pkg: WorkspacePackage,
  files: readonly SourceFile[],
): string[] {
  if (!isPluginPackage(pkg)) {
    return [];
  }
  return files
    .filter((file) => isPackagedSource(relative(pkg.dir, file.path).split(sep).join('/')))
    .flatMap((file) =>
      valueImportsOf(file).flatMap((source) => {
        const problem = deepSharedImportProblemOf(source);
        return problem === undefined ? [] : [`${file.path}：${problem}`];
      }),
    );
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
  const dependencies = 'dependencies' in manifest ? toRecord(manifest.dependencies) : {};
  const devDependencies = 'devDependencies' in manifest ? toRecord(manifest.devDependencies) : {};
  return { name, dir: dirname(manifestPath), dependencies, devDependencies };
}

function loadSourceFiles(pkg: WorkspacePackage): SourceFile[] {
  return globSync(join(pkg.dir, '**/*.{ts,tsx}'), { exclude: ['**/node_modules/**'] }).map(
    (path) => ({ path, content: readFileSync(path, 'utf8') }),
  );
}

if (import.meta.main) {
  const packages = globSync('{apps,packages,plugins,tests/fixtures/plugins}/*/package.json').map(
    loadWorkspacePackage,
  );
  const violations = packages.flatMap((pkg) => {
    const files = loadSourceFiles(pkg);
    return [
      ...checkInternalDependencies(pkg, packages),
      ...checkPluginDependencies(pkg, packages),
      ...checkThirdPartyDependencies(pkg),
      ...checkRelativeImports(pkg, files),
      ...checkPluginTypeImports(pkg, files, packages),
      ...checkPluginSharedImports(pkg, files),
      ...checkCanvasKernelImports(files),
      ...checkSafeModeImports(files),
      ...checkReactFreeEntries(files),
    ];
  });
  if (violations.length > 0) {
    console.error(`依赖边界检查没通过（${violations.length} 处）：`);
    violations.forEach((violation) => console.error(`  ${violation}`));
    process.exit(1);
  }
  console.log(`依赖边界检查通过：${packages.length} 个包`);
}

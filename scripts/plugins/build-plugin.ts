/**
 * 构建插件包里的代码（需求 0241，设计第 8.1 节）：用 Vite 8 的库模式（底下是 Rolldown，跟壳子同一套 JSX、CSS 模块处理），
 * 前端部分按浏览器条件打成 `page.js`（有 CSS 就有 `page.css`），后台部分和 `shared.js` 按 Node 条件打。共享模块一律
 * external、运行时由壳子提供；去掉注释、不出 sourcemap，所以只改注释时产物不变。
 */
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { isAbsolute, join, relative, sep } from 'node:path';
import { APP_SHARED_MODULES, PLUGIN_PAGE_FILES, SHARED_MODULES } from '@openatelier/sdk';
import { build, parseAst, type InlineConfig, type Plugin } from 'vite';
import type { PluginEntries } from './plugin-directory.ts';
import { isPackagedSource } from './plugin-units.ts';

/** 构建出来的东西：包里每个文件（相对路径用 `/`）、有哪几部分、两侧从共享模块导入了哪些名字。 */
export interface BuiltParts {
  readonly files: ReadonlyMap<string, Buffer>;
  readonly hasStyle: boolean;
  readonly imports: { page: Record<string, string[]>; host: Record<string, string[]> };
}

const SHARED_MODULE_NAMES: ReadonlySet<string> = new Set([
  ...SHARED_MODULES,
  ...APP_SHARED_MODULES,
]);
const NODE_PREFIX = 'node:';
const CSS_EXTENSION = '.css';
const JAVASCRIPT_EXTENSION = '.js';
const PAGE_CHUNK_PREFIX = 'chunks/page-';
const POSIX_SEPARATOR = '/';
const DEFAULT_IMPORT = 'default';
const NAMESPACE_IMPORT = '*';
/** 共享模块的包名：`react-dom/client` 的包是 `react-dom`，`@openatelier/sdk` 的包就是它自己。 */
const SCOPED_PACKAGE_SEGMENTS = 2;

function packageNameOf(specifier: string): string {
  const segments = specifier.split(POSIX_SEPARATOR);
  const length = specifier.startsWith('@') ? SCOPED_PACKAGE_SEGMENTS : 1;
  return segments.slice(0, length).join(POSIX_SEPARATOR);
}

const SHARED_PACKAGES: ReadonlySet<string> = new Set([...SHARED_MODULE_NAMES].map(packageNameOf));

function isNodeBuiltin(specifier: string): boolean {
  return specifier.startsWith(NODE_PREFIX) || builtinModules.includes(specifier);
}

/**
 * 深路径 import 共享模块的包（`@openatelier/sdk/src/x`、`react-dom/server`）会把那份代码打进插件包，运行时就有两份，
 * 直接构建失败。
 */
function rejectDeepSharedImports(): Plugin {
  return {
    name: 'openatelier-shared-modules',
    enforce: 'pre',
    resolveId(source) {
      const isDeepImport =
        !SHARED_MODULE_NAMES.has(source) && SHARED_PACKAGES.has(packageNameOf(source));
      if (isDeepImport) {
        this.error(
          `${source} 是共享模块的深路径：共享模块只能按 ${[...SHARED_MODULE_NAMES].join('、')} 这些名字 import`,
        );
      }
      return null;
    },
  };
}

/** Rollup 约定的虚拟模块前缀（Vite 的 preload 帮手这类），不是磁盘上的文件。 */
const VIRTUAL_MODULE_PREFIX = '\0';
const QUERY_MARK = '?';
const PARENT_DIRECTORY = '..';
const NODE_MODULES = 'node_modules';

function filePathOf(moduleId: string): string {
  const queryAt = moduleId.indexOf(QUERY_MARK);
  return queryAt === -1 ? moduleId : moduleId.slice(0, queryAt);
}

/** 这个模块打进包合不合规矩：插件目录里的要会进包，目录外的要是第三方依赖。合规矩回 undefined，不合回说明。 */
function packagingProblemOf(root: string, file: string): string | undefined {
  const isThirdParty = file.split(sep).includes(NODE_MODULES);
  if (isThirdParty) {
    return undefined;
  }
  const relativePath = relative(root, file);
  const isOutsidePlugin = relativePath.startsWith(PARENT_DIRECTORY) || isAbsolute(relativePath);
  if (isOutsidePlugin) {
    return `${file} 在插件目录外、又不是第三方依赖：工作区里别的包只能按共享模块的名字 import`;
  }
  const packagedPath = relativePath.split(sep).join(POSIX_SEPARATOR);
  if (!isPackagedSource(packagedPath)) {
    return `${packagedPath} 不算插件会进包的文件（测试、测试帮手、src/ 以外的代码）：入口不能引用它`;
  }
  return undefined;
}

/**
 * 进了包的每个源文件都要在插件的发布单元里（设计第 8.5 节，一审 M3）：入口引了测试帮手、`src/` 以外的代码，只改它时
 * 按路径规则不涨号、指纹却变了，同一个版本号就有两份内容。插件目录外、又不在 node_modules 里的（工作区别的包）也拦下；
 * 共享模块、Node 内置模块是 external，不进包，不在这里。
 */
function rejectUnpackagedSources(root: string): Plugin {
  // 模块 id 是解析过符号链接的真路径（macOS 的临时目录 /var 是 /private/var 的链接），插件目录也要比真路径
  const realRoot = realpathSync(root);
  return {
    name: 'openatelier-packaged-sources',
    buildEnd() {
      const problems = [...this.getModuleIds()]
        .filter((id) => !id.startsWith(VIRTUAL_MODULE_PREFIX) && isAbsolute(id))
        .flatMap((id) => packagingProblemOf(realRoot, filePathOf(id)) ?? []);
      if (problems.length > 0) {
        this.error(problems.join('\n'));
      }
    },
  };
}

function commonConfig(root: string): InlineConfig {
  return {
    configFile: false,
    root,
    mode: 'production',
    logLevel: 'warn',
    // 写死空的 postcss 配置：不然 Vite 会从插件目录往上找 postcss 配置、在打包进程里执行它（一审 M1）
    css: { postcss: {} },
    plugins: [rejectDeepSharedImports(), rejectUnpackagedSources(root)],
  };
}

const OUTPUT_COMMON = {
  comments: false,
  sourcemap: false,
} as const;

async function buildPage(root: string, entry: string, outDirectory: string): Promise<void> {
  await build({
    ...commonConfig(root),
    build: {
      outDir: outDirectory,
      emptyOutDir: false,
      sourcemap: false,
      minify: false,
      cssMinify: true,
      // 只有一个入口时跟 false 一样出一份 CSS；false 时 Vite 会在 CSS 末尾留下 /*$vite$:1*/ 这个记号（8.4 实测）
      cssCodeSplit: true,
      lib: { entry: { page: entry }, formats: ['es'] },
      rolldownOptions: {
        external: (id) => SHARED_MODULE_NAMES.has(id),
        experimental: { attachDebugInfo: 'none' },
        output: {
          ...OUTPUT_COMMON,
          entryFileNames: '[name].js',
          chunkFileNames: `${PAGE_CHUNK_PREFIX}[name]-[hash].js`,
          assetFileNames: (asset) =>
            asset.names.some((name) => name.endsWith(CSS_EXTENSION))
              ? PLUGIN_PAGE_FILES.style
              : 'assets/[name]-[hash][extname]',
        },
      },
    },
  });
}

async function buildHost(
  root: string,
  inputs: Readonly<Record<string, string>>,
  outDirectory: string,
): Promise<void> {
  await build({
    ...commonConfig(root),
    ssr: { noExternal: true, target: 'node' },
    build: {
      outDir: outDirectory,
      emptyOutDir: false,
      sourcemap: false,
      minify: false,
      ssr: true,
      rolldownOptions: {
        input: inputs,
        external: (id) => SHARED_MODULE_NAMES.has(id) || isNodeBuiltin(id),
        experimental: { attachDebugInfo: 'none' },
        output: {
          ...OUTPUT_COMMON,
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/host-[name]-[hash].js',
        },
      },
    },
  });
}

function listFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'));
}

function importedNamesOf(code: string): Map<string, Set<string>> {
  const imports = new Map<string, Set<string>>();
  for (const statement of parseAst(code).body) {
    if (statement.type !== 'ImportDeclaration' || typeof statement.source.value !== 'string') {
      continue;
    }
    const specifier = statement.source.value;
    if (!SHARED_MODULE_NAMES.has(specifier)) {
      continue;
    }
    const names = imports.get(specifier) ?? new Set<string>();
    for (const imported of statement.specifiers) {
      if (imported.type === 'ImportDefaultSpecifier') {
        names.add(DEFAULT_IMPORT);
      } else if (imported.type === 'ImportNamespaceSpecifier') {
        names.add(NAMESPACE_IMPORT);
      } else {
        names.add(
          imported.imported.type === 'Identifier'
            ? imported.imported.name
            : imported.imported.value,
        );
      }
    }
    imports.set(specifier, names);
  }
  return imports;
}

function sideOf(file: string): 'page' | 'host' {
  return file === PLUGIN_PAGE_FILES.page || file.startsWith(PAGE_CHUNK_PREFIX) ? 'page' : 'host';
}

function sortedImports(side: ReadonlyMap<string, ReadonlySet<string>>): Record<string, string[]> {
  return Object.fromEntries(
    [...side.entries()]
      .toSorted(([left], [right]) => (left < right ? -1 : 1))
      .map(([specifier, names]) => [specifier, [...names].toSorted()]),
  );
}

function collectImports(files: ReadonlyMap<string, Buffer>): BuiltParts['imports'] {
  const sides = { page: new Map<string, Set<string>>(), host: new Map<string, Set<string>>() };
  for (const [file, bytes] of files) {
    if (!file.endsWith(JAVASCRIPT_EXTENSION)) {
      continue;
    }
    const side = sides[sideOf(file)];
    for (const [specifier, names] of importedNamesOf(bytes.toString('utf8'))) {
      const merged = side.get(specifier) ?? new Set<string>();
      names.forEach((name) => merged.add(name));
      side.set(specifier, merged);
    }
  }
  return { page: sortedImports(sides.page), host: sortedImports(sides.host) };
}

/**
 * 构建插件的几部分到 `outDirectory`（要是空目录），读回每个文件。前端部分 `page.js`、`page.css`、`chunks/page-*`；
 * 后台部分 `host.js`、`shared.js`、`chunks/host-*`（后台部分 import `shared.js` 用的是同一份）。
 * @throws 构建失败时（Vite 的错误原样抛出，带文件和行号）
 */
export async function buildPluginParts(
  plugin: { readonly directory: string; readonly entries: PluginEntries },
  outDirectory: string,
): Promise<BuiltParts> {
  const { directory, entries } = plugin;
  if (entries.page !== undefined) {
    await buildPage(directory, entries.page, outDirectory);
  }
  const hostInputs: Record<string, string> = {
    ...(entries.host === undefined ? {} : { host: entries.host }),
    ...(entries.shared === undefined ? {} : { shared: entries.shared }),
  };
  if (Object.keys(hostInputs).length > 0) {
    await buildHost(directory, hostInputs, outDirectory);
  }
  const files = new Map(
    listFiles(outDirectory)
      .toSorted()
      .map((file) => [file, readFileSync(join(outDirectory, ...file.split('/')))] as const),
  );
  return { files, hasStyle: files.has(PLUGIN_PAGE_FILES.style), imports: collectImports(files) };
}

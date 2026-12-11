import { APP_SHARED_MODULES, SHARED_MODULES, type SharedModuleName } from '@openatelier/sdk';

// 共享模块怎么由壳子提供（需求 0237）：每个共享模块一个入口，页面 <head> 里一张 import map 把模块名指过去。正式构建里共享模块
// 单独构建进 shared/，页面自己的代码也经 import map 取；开发模式（Vite）里每个入口是一个虚拟模块，它里面的裸导入跟页面自己的
// 一样由 Vite 改写到同一个预构建地址，所以插件经 import map 拿到的跟页面是同一份。这里只放构建时、开发服务器都用的纯规则，
// 读文件、起构建的在 vite.config.ts。

/** 壳子提供的全部共享模块：插件能用的，加上只给壳子和 sdk 共用的。 */
export const PAGE_SHARED_MODULES: readonly SharedModuleName[] = [
  ...SHARED_MODULES,
  ...APP_SHARED_MODULES,
];

/** 正式构建里共享模块放在页面产物的哪个子目录。 */
export const SHARED_DIRECTORY = 'shared';

/** 共享入口的虚拟模块前缀：后面跟 {@link sharedFileNameOf} 的名字。 */
export const SHARED_ENTRY_PREFIX = 'virtual:openatelier/shared/';

// 只有合法的标识符能写进 `export const { … }`；CommonJS 包的导出对象里偶尔有 `__esModule` 这类，照样是合法标识符
const IDENTIFIER = /^[$A-Z_a-z][$\w]*$/;
const DEFAULT_EXPORT = 'default';

/** 是不是壳子提供的共享模块：只认整个说明符，子路径（比如 `@openatelier/ui/theme.css`）不算。 */
export function isSharedModule(specifier: string): specifier is SharedModuleName {
  return PAGE_SHARED_MODULES.some((name) => name === specifier);
}

/** 共享模块的文件名（不带扩展名）：`react/jsx-runtime` → `react__jsx-runtime`，`@openatelier/sdk` → `openatelier__sdk`。 */
export function sharedFileNameOf(name: SharedModuleName): string {
  return name.replace('@', '').replaceAll('/', '__');
}

/** 从文件名认回共享模块；不是共享入口时是 `undefined`。 */
export function sharedModuleOfFileName(fileName: string): SharedModuleName | undefined {
  return PAGE_SHARED_MODULES.find((name) => sharedFileNameOf(name) === fileName);
}

/**
 * 一个共享模块的入口源码。ES 模块整个转出具名导出；CommonJS 包（React 一家）只写 `export *` 拿不到具名导出（页面起不来，
 * 技术验证实测），所以按构建时读出的导出名逐个写出来，`default` 是整个导出对象。ES 模块的 `default` 不转出：插件和壳子都只用
 * 具名导入。
 * @param commonJsExports CommonJS 包的导出名；ES 模块不给
 */
export function sharedEntrySource(
  name: SharedModuleName,
  commonJsExports?: readonly string[],
): string {
  const specifier = JSON.stringify(name);
  if (commonJsExports === undefined) {
    return `export * from ${specifier};\n`;
  }
  const names = commonJsExports.filter((key) => key !== DEFAULT_EXPORT && IDENTIFIER.test(key));
  return [
    `import shared from ${specifier};`,
    'export default shared;',
    `export const { ${names.join(', ')} } = shared;`,
    '',
  ].join('\n');
}

/** import map 的内容：每个共享模块指到 `urlOf` 给的地址。 */
export function importMapOf(urlOf: (name: SharedModuleName) => string): string {
  const imports = Object.fromEntries(PAGE_SHARED_MODULES.map((name) => [name, urlOf(name)]));
  return JSON.stringify({ imports });
}

/**
 * 页面构建和共享构建都打进去的模块：有的话，同一段代码在页面上有两份（比如经子路径引了共享模块里的文件）。
 * 虚拟模块（id 以 `\0` 开头）是构建工具自己的帮手，两边各一份不算。
 */
export function overlappingModules(
  pageModuleIds: Iterable<string>,
  sharedModuleIds: Iterable<string>,
): string[] {
  const shared = new Set(sharedModuleIds);
  return [...pageModuleIds].filter((id) => !id.startsWith('\0') && shared.has(id)).toSorted();
}

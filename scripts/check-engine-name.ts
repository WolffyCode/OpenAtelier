/**
 * 引擎名门禁：内部引擎的名字只许出现在引擎插件里（docs/code-style.md「名字」，需求 0015）。
 * 扫仓库里每个文件的路径和内容，不分大小写。引擎的名字和包的 scope 由引擎插件声明
 * （scripts/lib/engine-declaration.ts），这里不写，所以本文件和它的测试自己也不含这个词。
 */
import { readFileSync } from 'node:fs';
import {
  ENGINE_PLUGIN_DIR,
  readEngineDeclaration,
  type EngineDeclaration,
} from './lib/engine-declaration.ts';
import { listRepositoryFiles } from './lib/git.ts';
import { isPresent, isReadableTextFile } from './lib/text-files.ts';

/** 仓库里的一个文件：路径相对仓库根；只查路径的文件（二进制、软链接）没有内容。 */
export interface RepositoryFile {
  readonly path: string;
  readonly content?: string;
}

/** 放行到什么程度：全部；只许引擎的包名（含整个 scope 的通配 `<scope>*`）；只许引擎插件自己依赖的那几个引擎包名。 */
type Allowance = 'everything' | 'engine-packages' | 'engine-plugin-dependencies';

interface AllowedPlace {
  /** 一个文件，或者以 / 结尾的目录。 */
  readonly path: string;
  readonly allowance: Allowance;
}

// 每一条为什么放行、什么时候撤，见需求 0015「放行清单」
const ALLOW_LIST: readonly AllowedPlace[] = [
  { path: ENGINE_PLUGIN_DIR, allowance: 'everything' },
  { path: 'pnpm-lock.yaml', allowance: 'everything' },
  { path: 'pnpm-workspace.yaml', allowance: 'engine-packages' },
  { path: 'knip.jsonc', allowance: 'engine-plugin-dependencies' },
];
// scope 后面跟包名，或者跟 *：pnpm 配置里可以用 `<scope>*` 一行代表引擎的整个包家族
const PACKAGE_NAME_OR_WILDCARD = String.raw`(?:\*|[a-z0-9][a-z0-9._~-]*)`;
const REGEXP_SPECIAL_CHARACTERS = /[.*+?^${}()|[\]\\/]/g;

function isDirectory(place: AllowedPlace): boolean {
  return place.path.endsWith('/');
}

function allowanceOf(path: string): Allowance | undefined {
  const place = ALLOW_LIST.find((candidate) =>
    isDirectory(candidate) ? path.startsWith(candidate.path) : path === candidate.path,
  );
  return place?.allowance;
}

/** 抹掉一行里放行的引擎包名，剩下的部分再找引擎的名字。 */
function maskAllowedPackageNames(
  line: string,
  allowance: Allowance,
  engine: EngineDeclaration,
): string {
  const escapedScope = engine.packageScope.replace(REGEXP_SPECIAL_CHARACTERS, '\\$&');
  const packageNamePattern = new RegExp(`${escapedScope}${PACKAGE_NAME_OR_WILDCARD}`, 'g');
  return line.replace(packageNamePattern, (packageName) => {
    const isAllowed =
      allowance === 'engine-packages' || engine.pluginDependencies.includes(packageName);
    return isAllowed ? '' : packageName;
  });
}

function findContentViolations(
  file: RepositoryFile,
  allowance: Allowance | undefined,
  engine: EngineDeclaration,
): string[] {
  const { content } = file;
  // 整个文件先查一遍，绝大多数文件到这里就走了，不用逐行拆
  if (content === undefined || !content.toLowerCase().includes(engine.name)) {
    return [];
  }
  const violations: string[] = [];
  content.split('\n').forEach((line, index) => {
    const scannedLine =
      allowance === undefined ? line : maskAllowedPackageNames(line, allowance, engine);
    if (scannedLine.toLowerCase().includes(engine.name)) {
      violations.push(`${file.path}:${index + 1}：${line.trim()}`);
    }
  });
  return violations;
}

/** 放行清单以外出现引擎名字的地方：路径报路径，内容报 `路径:行号：那一行`。 */
export function findEngineNameViolations(
  files: readonly RepositoryFile[],
  engine: EngineDeclaration,
): string[] {
  return files.flatMap((file) => {
    const allowance = allowanceOf(file.path);
    if (allowance === 'everything') {
      return [];
    }
    const hasEngineNameInPath = file.path.toLowerCase().includes(engine.name);
    const pathViolations = hasEngineNameInPath ? [`${file.path}：路径里有引擎的名字`] : [];
    return [...pathViolations, ...findContentViolations(file, allowance, engine)];
  });
}

/** 放行清单里已经不含引擎名字（或者已经没了）的文件：放行过期，该删掉。整个目录的放行不查。 */
export function findStaleAllowances(
  files: readonly RepositoryFile[],
  engine: EngineDeclaration,
): string[] {
  return ALLOW_LIST.filter((place) => !isDirectory(place))
    .filter((place) => {
      const content = files.find((file) => file.path === place.path)?.content;
      return !(content?.toLowerCase().includes(engine.name) ?? false);
    })
    .map(
      (place) =>
        `${place.path}：已经不含引擎的名字，放行过期，从 scripts/check-engine-name.ts 的放行清单里删掉这一条`,
    );
}

if (import.meta.main) {
  const engine = readEngineDeclaration();
  const files: RepositoryFile[] = listRepositoryFiles()
    .filter(isPresent)
    .map((path) =>
      isReadableTextFile(path) ? { path, content: readFileSync(path, 'utf8') } : { path },
    );
  const violations = [
    ...findEngineNameViolations(files, engine),
    ...findStaleAllowances(files, engine),
  ];
  if (violations.length > 0) {
    console.error(
      `引擎名门禁没通过（${violations.length} 处）。内部引擎的名字只许出现在 ${ENGINE_PLUGIN_DIR} 里，别处写「内部引擎」（docs/code-style.md「名字」）：`,
    );
    violations.forEach((violation) => console.error(`  ${violation}`));
    process.exit(1);
  }
  console.log(`引擎名门禁通过：${files.length} 个文件`);
}

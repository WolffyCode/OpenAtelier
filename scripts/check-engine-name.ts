/**
 * 引擎名门禁：内部引擎的名字不许出现在仓库里，别处写「内部引擎」（docs/code-style.md「名字」，需求 0015、0251）。
 * 扫仓库里每个文件的路径和内容，不分大小写。
 */
import { readFileSync } from 'node:fs';
import { listRepositoryFiles } from './lib/git.ts';
import { isPresent, isReadableTextFile } from './lib/text-files.ts';

// 引擎的名字只写在这一处。原来由引擎插件在自己的 package.json 里声明、门禁去读；0251 删了第 1 版的引擎插件，按新实现
// 重做之前仓库里没有引擎的代码，但这条规矩照守。引擎重做时把名字搬回引擎插件的声明，门禁改回读那里、放行引擎插件
const ENGINE_NAME = 'paseo';
// 本文件自己写着引擎的名字；除此之外哪里都不放行
const SELF = 'scripts/check-engine-name.ts';

/** 仓库里的一个文件：路径相对仓库根；只查路径的文件（二进制、软链接）没有内容。 */
export interface RepositoryFile {
  readonly path: string;
  readonly content?: string;
}

function findContentViolations(file: RepositoryFile, engineName: string): string[] {
  const { content } = file;
  // 整个文件先查一遍，绝大多数文件到这里就走了，不用逐行拆
  if (content === undefined || !content.toLowerCase().includes(engineName)) {
    return [];
  }
  const violations: string[] = [];
  content.split('\n').forEach((line, index) => {
    if (line.toLowerCase().includes(engineName)) {
      violations.push(`${file.path}:${index + 1}：${line.trim()}`);
    }
  });
  return violations;
}

/** 出现引擎名字的地方（本文件除外）：路径报路径，内容报 `路径:行号：那一行`。 */
export function findEngineNameViolations(
  files: readonly RepositoryFile[],
  engineName: string = ENGINE_NAME,
): string[] {
  return files
    .filter((file) => file.path !== SELF)
    .flatMap((file) => {
      const hasEngineNameInPath = file.path.toLowerCase().includes(engineName);
      const pathViolations = hasEngineNameInPath ? [`${file.path}：路径里有引擎的名字`] : [];
      return [...pathViolations, ...findContentViolations(file, engineName)];
    });
}

if (import.meta.main) {
  const files: RepositoryFile[] = listRepositoryFiles()
    .filter(isPresent)
    .map((path) =>
      isReadableTextFile(path) ? { path, content: readFileSync(path, 'utf8') } : { path },
    );
  const violations = findEngineNameViolations(files);
  if (violations.length > 0) {
    console.error(
      `引擎名门禁没通过（${violations.length} 处）。内部引擎的名字不许出现，写「内部引擎」（docs/code-style.md「名字」）：`,
    );
    violations.forEach((violation) => console.error(`  ${violation}`));
    process.exit(1);
  }
  console.log(`引擎名门禁通过：${files.length} 个文件`);
}

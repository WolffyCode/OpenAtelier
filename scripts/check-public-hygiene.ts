/**
 * 公开仓库卫生：不提交本机绝对路径。密钥由 CI 里的 gitleaks 扫；公司内部信息写不成规则
 * （名单放进公开仓库本身就是泄露），靠 PR 自查清单。
 */
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { listRepositoryFiles } from './lib/git.ts';

const LOCAL_PATH_PATTERNS: readonly RegExp[] = [
  /\/Users\/[^/\s'"`]+/,
  /\/home\/[^/\s'"`]+/,
  /\/Volumes\/[^/\s'"`]+/,
  /\b[A-Za-z]:\\Users\\/,
];
const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.ico',
  '.icns',
  '.webp',
  '.woff',
  '.woff2',
  '.zip',
]);

/** 找出一段文本里像本机绝对路径的位置，返回 `行号：内容`。 */
export function findLocalPaths(content: string): string[] {
  const findings: string[] = [];
  content.split('\n').forEach((line, index) => {
    const hasLocalPath = LOCAL_PATH_PATTERNS.some((pattern) => pattern.test(line));
    if (hasLocalPath) {
      findings.push(`${index + 1}：${line.trim()}`);
    }
  });
  return findings;
}

if (import.meta.main) {
  const textFiles = listRepositoryFiles().filter(
    // 软链接不读：它指向的文件本身也在列表里，指向目录的读不了
    (path) =>
      existsSync(path) &&
      lstatSync(path).isFile() &&
      !BINARY_EXTENSIONS.has(extname(path).toLowerCase()),
  );
  const violations = textFiles.flatMap((path) =>
    findLocalPaths(readFileSync(path, 'utf8')).map((finding) => `${path}:${finding}`),
  );
  if (violations.length > 0) {
    console.error('发现本机绝对路径（公开仓库不能带），改成相对路径或 ~ 开头的写法：');
    violations.forEach((violation) => console.error(`  ${violation}`));
    process.exit(1);
  }
  console.log(`公开仓库卫生检查通过：${textFiles.length} 个文件`);
}

/**
 * 公开仓库卫生：不提交本机绝对路径。密钥由 CI 里的 gitleaks 扫；公司内部信息写不成规则
 * （名单放进公开仓库本身就是泄露），靠 PR 自查清单。
 */
import { readFileSync } from 'node:fs';
import { listRepositoryFiles } from './lib/git.ts';
import { isReadableTextFile } from './lib/text-files.ts';

const LOCAL_PATH_PATTERNS: readonly RegExp[] = [
  /\/Users\/[^/\s'"`]+/,
  /\/home\/[^/\s'"`]+/,
  /\/Volumes\/[^/\s'"`]+/,
  /\b[A-Za-z]:\\Users\\/,
];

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
  const textFiles = listRepositoryFiles().filter(isReadableTextFile);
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

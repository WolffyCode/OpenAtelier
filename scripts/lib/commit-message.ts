/** 提交信息的类型，按 Conventional Commits 的常用集合。 */
export const COMMIT_TYPES: readonly string[] = [
  'feat',
  'fix',
  'docs',
  'test',
  'refactor',
  'perf',
  'build',
  'ci',
  'chore',
  'revert',
];
const SUBJECT_PATTERN = new RegExp(`^(${COMMIT_TYPES.join('|')})(\\([a-z0-9-]+\\))?!?: \\S`);
// Git 自己生成的合并、回滚标题
const GIT_GENERATED_PREFIXES = ['Merge ', 'Revert "'];

/** 提交信息的标题行是不是写成了 `<类型>: <描述>`。 */
export function isValidSubject(subject: string): boolean {
  const isGitGenerated = GIT_GENERATED_PREFIXES.some((prefix) => subject.startsWith(prefix));
  return isGitGenerated || SUBJECT_PATTERN.test(subject);
}

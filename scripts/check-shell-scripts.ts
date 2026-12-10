/**
 * shell 脚本门禁（需求 0226）：仓库里每个 `.sh` 都要
 * - 过 `sh -n` 语法检查；
 * - 开头有 `set -u`：用到没设的变量直接退出，不拿空串接着跑（比如拿空路径去 `mv`、`rm -rf`）；
 * - 变量一律写成 `${变量}`：`$变量` 后面紧跟中文时 bash 会把中文当成变量名的一部分，`set -u` 下正好在半中间退出
 *   （软件更新的换包脚本在验证时踩过）。`$1`、`$#`、`$$`、`$(…)` 这些不是变量名的不管；注释里的不管。
 *
 * 只按行粗看、不真的解析 shell，有两处局限：引号里的「空格 + #」会被当成注释，后面那段漏查；单引号里 awk 的 `$NF`
 * 这类写法会被误报（awk 里的字段写成 `$1` 这样的数字，或者把 awk 程序挪到单独的文件里）。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { listRepositoryFiles } from './lib/git.ts';
import { isReadableTextFile } from './lib/text-files.ts';

const SHELL_EXTENSION = '.sh';
/** `$` 后面紧跟能当变量名开头的字：字母、下划线，或者非 ASCII 的字（bash 在多字节环境里也可能认进名字）。 */
const UNBRACED_VARIABLE = /\$(?=[A-Za-z_\u0080-￿])/;
/** 行首或空白后面的 `#` 起是注释（`$#`、`${变量##…}` 里的 `#` 前面不是空白）。 */
const COMMENT = /(^|\s)#.*$/;
const SET_NOUNSET = /^set -[a-z]*u[a-z]*\s*$/m;

/** 一个脚本的一处问题。 */
export interface ShellProblem {
  readonly file: string;
  /** 行号；整个文件的问题（语法、没有 set -u）是 undefined。 */
  readonly line: number | undefined;
  readonly message: string;
}

/** 看一个脚本的内容：没有 `set -u`、变量没加花括号。语法由 {@link checkSyntax} 单独查。 */
export function findShellProblems(file: string, content: string): ShellProblem[] {
  const problems: ShellProblem[] = [];
  if (!SET_NOUNSET.test(content)) {
    problems.push({ file, line: undefined, message: '开头要有 set -u' });
  }
  content.split('\n').forEach((text, index) => {
    const code = text.replace(COMMENT, '$1');
    if (UNBRACED_VARIABLE.test(code)) {
      problems.push({ file, line: index + 1, message: '变量要写成 ${变量}' });
    }
  });
  return problems;
}

function checkSyntax(file: string): ShellProblem[] {
  try {
    execFileSync('/bin/sh', ['-n', file], { stdio: ['ignore', 'ignore', 'pipe'] });
    return [];
  } catch (error) {
    const stderr: unknown = Reflect.get(Object(error), 'stderr');
    const detail = stderr instanceof Buffer ? stderr.toString('utf8').trim() : String(error);
    return [{ file, line: undefined, message: `sh -n 没过：${detail}` }];
  }
}

function describeProblem(problem: ShellProblem): string {
  const where =
    problem.line === undefined ? problem.file : `${problem.file}:${String(problem.line)}`;
  return `${where} ${problem.message}`;
}

if (import.meta.main) {
  const problems = listRepositoryFiles()
    .filter((path) => extname(path) === SHELL_EXTENSION && isReadableTextFile(path))
    .flatMap((path) => [
      ...checkSyntax(path),
      ...findShellProblems(path, readFileSync(path, 'utf8')),
    ]);
  if (problems.length > 0) {
    console.error(
      ['shell 脚本不合规矩：', ...problems.map((each) => `  ${describeProblem(each)}`)].join('\n'),
    );
    process.exit(1);
  }
  console.log('shell 脚本门禁通过');
}

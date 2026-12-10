import { describe, expect, test } from 'vitest';
import { findShellProblems } from './check-shell-scripts.ts';

const HEADER = '#!/bin/sh\n# 说明里写 $变量 不算\nset -u\n';

describe('shell 脚本门禁（需求 0226）', () => {
  test('变量都加了花括号、$1 $# $$ $( 这些不是变量名的：没问题', () => {
    const script = `${HEADER}name=\${1}\nwhile [ "$#" -gt 0 ]; do shift; done\necho "\${name}后面是中文" "$$" "$(date)" "$((1 + 2))"\nlast=\${name##*-}\n`;

    expect(findShellProblems('a.sh', script)).toEqual([]);
  });

  test('$变量 没加花括号的，后面紧跟中文的，都报出行号', () => {
    const script = `${HEADER}echo "$name"\necho "\${name}" "$名字"\n`;

    expect(findShellProblems('a.sh', script)).toEqual([
      { file: 'a.sh', line: 4, message: '变量要写成 ${变量}' },
      { file: 'a.sh', line: 5, message: '变量要写成 ${变量}' },
    ]);
  });

  test('没有 set -u 的报出来；set -eu 也算有', () => {
    expect(findShellProblems('a.sh', '#!/bin/sh\necho hi\n')).toEqual([
      { file: 'a.sh', line: undefined, message: '开头要有 set -u' },
    ]);
    expect(findShellProblems('a.sh', '#!/bin/sh\nset -eu\n')).toEqual([]);
  });
});

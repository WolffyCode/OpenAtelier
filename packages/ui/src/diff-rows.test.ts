import { expect, test } from 'vitest';
import { countDiffLines, diffRowsOf } from './diff-rows.ts';

const GIT_DIFF = [
  'diff --git a/x.sql b/x.sql',
  'index 1..2 100644',
  '--- a/x.sql',
  '+++ b/x.sql',
  '@@ -10,3 +10,2 @@ create table',
  ' 不变',
  '--- 删掉的注释',
  '-删掉',
  '+++ 加上的',
  '\\ No newline at end of file',
  '@@ -30 +29 @@',
  '-旧',
  '+新',
  '',
].join('\n');

test('行号按段往下数：删的写旧文件的，别的写新文件的；文件头和末尾没换行的说明不算', () => {
  expect(diffRowsOf(GIT_DIFF)).toEqual([
    { kind: 'gap', text: 'create table', lineNumber: null },
    { kind: 'context', text: '不变', lineNumber: 10 },
    { kind: 'removed', text: '-- 删掉的注释', lineNumber: 11 },
    { kind: 'removed', text: '删掉', lineNumber: 12 },
    { kind: 'added', text: '++ 加上的', lineNumber: 11 },
    { kind: 'gap', text: '', lineNumber: null },
    { kind: 'removed', text: '旧', lineNumber: 30 },
    { kind: 'added', text: '新', lineNumber: 29 },
  ]);
});

test('没有位置的照样分加减，没有行号；空的没有行', () => {
  expect(diffRowsOf('-a\n+b')).toEqual([
    { kind: 'removed', text: 'a', lineNumber: null },
    { kind: 'added', text: 'b', lineNumber: null },
  ]);
  expect(diffRowsOf('')).toEqual([]);
});

test('数加了几行、删了几行，不算文件头', () => {
  expect(countDiffLines(GIT_DIFF)).toEqual({ added: 2, removed: 3 });
  expect(countDiffLines('')).toEqual({ added: 0, removed: 0 });
});

import { describe, expect, test } from 'vitest';
import { mergeTitleOf, parseBatchArgs } from './batch-args.ts';

describe('攒批命令的参数', () => {
  test('按给的顺序列出分支，分支名后面可以用 = 指定合并标题；--dry-run 只试不合', () => {
    expect(parseBatchArgs(['feat/a', 'fix/b=fix: 修好 b', '--dry-run'])).toEqual({
      isDryRun: true,
      baseRef: 'origin/alpha',
      entries: [{ branch: 'feat/a' }, { branch: 'fix/b', title: 'fix: 修好 b' }],
    });
    expect(parseBatchArgs(['feat/a'])).toEqual({
      isDryRun: false,
      baseRef: 'origin/alpha',
      entries: [{ branch: 'feat/a' }],
    });
  });

  test('只试不合时能用 --base=<引用> 换批次的基点（验证攒批命令自己时用）；真合时不许换', () => {
    expect(parseBatchArgs(['--dry-run', '--base=ci/merge-batch', 'feat/a'])).toMatchObject({
      baseRef: 'ci/merge-batch',
    });
    expect(() => parseBatchArgs(['--base=ci/merge-batch', 'feat/a'])).toThrow(
      '--base 只能跟 --dry-run 一起用',
    );
  });

  test('没给分支、同一个分支给了两次、不认识的选项都报错', () => {
    expect(() => parseBatchArgs(['--dry-run'])).toThrow('至少给一个分支');
    expect(() => parseBatchArgs(['feat/a', 'feat/a=feat: x'])).toThrow('feat/a 给了两次');
    expect(() => parseBatchArgs(['feat/a', '--force'])).toThrow('不认识的选项 --force');
  });
});

describe('合并提交的标题', () => {
  test('指定了就用指定的', () => {
    const title = mergeTitleOf({
      branch: 'feat/a',
      override: 'feat: 指定的',
      specHeading: '0001 文档里的',
      firstSubject: 'feat: 提交里的',
    });
    expect(title).toBe('feat: 指定的');
  });

  test('分支里新加了需求文档：类型取分支的，描述和编号取文档的标题', () => {
    const title = mergeTitleOf({
      branch: 'feat/tree-select',
      specHeading: '0088 对话树里选几个对话一起归档',
      firstSubject: 'feat: 别的',
    });
    expect(title).toBe('feat: 对话树里选几个对话一起归档（0088）');
  });

  test('没有需求文档：用分支上第一个提交的标题；什么都没有时报错', () => {
    const fromCommit = mergeTitleOf({
      branch: 'fix/drop',
      specHeading: null,
      firstSubject: 'fix: 拖放不打开',
    });
    expect(fromCommit).toBe('fix: 拖放不打开');
    expect(() =>
      mergeTitleOf({ branch: 'fix/drop', specHeading: null, firstSubject: null }),
    ).toThrow('fix/drop 定不出合并标题');
  });
});

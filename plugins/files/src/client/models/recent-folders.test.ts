import { describe, expect, test, vi } from 'vitest';
import { withOpened, withoutFolder, type RecentFolder } from './recent-folders.ts';
import { openFolder, openTree, ROOT } from './tree-testing.ts';

function recent(name: string): RecentFolder {
  return { path: `/work/${name}`, name, openedAt: '2026-12-07T10:00:00Z' };
}

describe('最近打开的文件夹的规矩', () => {
  test('新打开的放最前面，同一个文件夹只留一条，最多 5 条', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map(recent);
    const reopened = withOpened(five, { ...recent('c'), openedAt: '2026-12-07T11:00:00Z' });
    expect(reopened.map((each) => each.name)).toEqual(['c', 'a', 'b', 'd', 'e']);
    expect(withOpened(five, recent('f')).map((each) => each.name)).toEqual([
      'f',
      'a',
      'b',
      'c',
      'd',
    ]);
  });

  test('从列表里去掉一个', () => {
    expect(withoutFolder([recent('a'), recent('b')], '/work/a')).toEqual([recent('b')]);
  });
});

describe('目录树卡记最近打开', () => {
  test('文件夹读出来（host 给了名字）就记下；所有卡共用一份，去掉了别的卡也跟着变', async () => {
    const first = await openTree();
    const second = await openTree();
    await openFolder(first);
    await vi.waitFor(() =>
      expect(second.model.getState().recents[0]).toMatchObject({ path: ROOT, name: 'app' }),
    );
    await second.model.dispatch('forgetRecentFolder', { path: ROOT });
    expect(first.model.getState().recents.map((each) => each.path)).not.toContain(ROOT);
  });
});

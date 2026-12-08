import { RemoteError } from '@openatelier/sdk';
import { createMemoryState } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { recentFoldersState, type RecentFolder } from '../../shared/index.ts';
import { withOpened, withoutFolder } from './recent-folders.ts';
import { openFolder, openTree, recordWarnings, ROOT } from './tree-testing.ts';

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

describe('目录树卡把最近打开记在插件状态里（需求 0087、0115）', () => {
  test('文件夹读出来（host 给了名字）就记进状态；同一台 host 上的卡共用一份，去掉了别的卡也跟着变', async () => {
    const state = createMemoryState();
    const first = await openTree({ state });
    const second = await openTree({ state });
    await openFolder(first);
    expect(state.get(recentFoldersState)[0]).toMatchObject({ path: ROOT, name: 'app' });
    await vi.waitFor(() =>
      expect(second.model.getState().recents[0]).toMatchObject({ path: ROOT, name: 'app' }),
    );
    await second.model.dispatch('forgetRecentFolder', { path: ROOT });
    expect(state.get(recentFoldersState)).toEqual([]);
    expect(first.model.getState().recents).toEqual([]);
  });

  test('状态里已经记着的（重开页面、别的窗口记的），新开的空卡一起来就列出来', async () => {
    const state = createMemoryState();
    state.write(recentFoldersState, [recent('kept')]);
    const tree = await openTree({ state });
    expect(tree.model.getState().recents).toEqual([recent('kept')]);
    state.write(recentFoldersState, [recent('other'), recent('kept')]);
    expect(tree.model.getState().recents.map((each) => each.name)).toEqual(['other', 'kept']);
  });

  test('记不进去（没连上本机 host）时不报错、界面照旧；× 没去掉时那一项还在，能再点', async () => {
    const state = createMemoryState();
    const tree = await openTree({ state });
    const warnings = recordWarnings(tree);
    const offline = new RemoteError({ code: 'UNAVAILABLE', message: '没连上' });
    state.failNextUpdate(offline);
    await openFolder(tree);
    await vi.waitFor(() => expect(tree.model.getState().folder?.name).toBe('app'));
    expect(state.get(recentFoldersState)).toEqual([]);
    await vi.waitFor(() =>
      expect(warnings).toEqual([{ name: 'files', args: ['状态 recent-folders 没记下', offline] }]),
    );
    state.write(recentFoldersState, [recent('kept')]);
    state.failNextUpdate(new RemoteError({ code: 'UNAVAILABLE', message: '没连上' }));
    await tree.model.dispatch('forgetRecentFolder', { path: '/work/kept' });
    expect(tree.model.getState().recents).toEqual([recent('kept')]);
    expect(warnings).toHaveLength(2);
    await tree.model.dispatch('forgetRecentFolder', { path: '/work/kept' });
    expect(tree.model.getState().recents).toEqual([]);
  });
});

import { describe, expect, test } from 'vitest';
import { agentIn, HOST, project, treeData } from './test-agents.ts';
import { conversationKeyOf } from './tree-rows.ts';
import { findMatch, searchTree } from './tree-search.ts';

const REPO = project('repo');
const LIWA = project('liwa');

describe('搜索', () => {
  test('找第一处，不分大小写；空的、找不到时为 null', () => {
    expect(findMatch('Fix Login Page', 'login')).toEqual({ start: 4, end: 9 });
    expect(findMatch('修复登录页', ' 登录 ')).toEqual({ start: 2, end: 4 });
    expect(findMatch('修复登录页', '   ')).toBeNull();
    expect(findMatch('修复登录页', '注册')).toBeNull();
  });

  test('按标题命中，结果按项目分组，项目按树里的先后，不带目录的在最后', () => {
    const data = treeData(
      [
        agentIn('repo', { title: '修 login 闪烁' }),
        agentIn('repo', { title: '加搜索' }),
        agentIn('liwa', { title: 'Login 改版' }),
        agentIn('scratch', { title: 'login 是什么' }),
        agentIn('other', { title: 'login 别的树' }),
      ],
      ['scratch'],
    );
    const result = searchTree({ projects: [LIWA, REPO], pinnedKeys: [] }, data, 'LOGIN');
    expect(result.hitCount).toBe(3);
    expect(result.groups.map((group) => [group.name, group.hits.map((hit) => hit.title)])).toEqual([
      ['liwa', ['Login 改版']],
      ['repo', ['修 login 闪烁']],
      [null, ['login 是什么']],
    ]);
    expect(result.groups[0]?.hits[0]?.titleMatch).toEqual({ start: 0, end: 5 });
  });

  test('项目名命中时这个项目的对话全算命中，项目名高亮、标题不高亮', () => {
    const data = treeData([
      agentIn('liwa', { title: '改版' }),
      agentIn('repo', { title: '加搜索' }),
    ]);
    const result = searchTree({ projects: [LIWA, REPO], pinnedKeys: [] }, data, 'iw');
    expect(result.groups).toEqual([
      expect.objectContaining({ name: 'liwa', nameMatch: { start: 1, end: 3 } }),
    ]);
    expect(result.groups[0]?.hits[0]?.titleMatch).toBeNull();
  });

  test('每个结果就是它在列表上的那一行（需求 0133）：带着置顶没有、所在项目的路径，右键菜单和悬停按钮照列表出', () => {
    const pinned = agentIn('repo', { title: '修 login' });
    const loose = agentIn('scratch', { title: 'login 随便问问' });
    const data = treeData([pinned, loose], ['scratch']);
    const pinnedKeys = [conversationKeyOf(HOST, pinned.agent.id)];
    const hits = searchTree({ projects: [REPO], pinnedKeys }, data, 'login').groups.flatMap(
      (group) => group.hits,
    );
    expect(
      hits.map(({ kind, title, isPinned, folderPath }) => ({ kind, title, isPinned, folderPath })),
    ).toEqual([
      { kind: 'conversation', title: '修 login', isPinned: true, folderPath: '/repo/repo' },
      { kind: 'conversation', title: 'login 随便问问', isPinned: false, folderPath: null },
    ]);
  });

  test('搜索词是空的时列出全部；没有标题的对话只能靠项目名命中', () => {
    const data = treeData([agentIn('repo', { title: null }), agentIn('repo', { title: '加搜索' })]);
    expect(searchTree({ projects: [REPO], pinnedKeys: [] }, data, '').hitCount).toBe(2);
    expect(searchTree({ projects: [REPO], pinnedKeys: [] }, data, '未命名对话').hitCount).toBe(0);
  });
});

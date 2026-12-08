import { describe, expect, test } from 'vitest';
import { treeModel } from './tree.ts';

function risksOf(commands: Record<string, { readonly risk: string }>): Record<string, string> {
  return Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.risk]));
}

// 风险按「只读窗口里做了、没存下来，用户会不会以为丢了东西」定（技术方案 9.4、需求 0122）：只动怎么看的（收起展开、选中、
// 搜索、选择模式、已归档视图、在访达中显示、关提示、流程里的取消）是 read；开卡、经后台改对话、改这棵树的项目和置顶是 safe。
// 每条命令都列在表里，新加的命令没归类就红
const EXPECTED_RISKS = [
  {
    name: '对话树',
    commands: treeModel.commands,
    risks: {
      setCollapsed: 'read',
      setProjectsCollapsed: 'read',
      setExpanded: 'read',
      select: 'read',
      moveSelection: 'read',
      openSearch: 'read',
      setSearchQuery: 'read',
      closeSearch: 'read',
      startSelection: 'read',
      pressInSelection: 'read',
      exitSelection: 'read',
      openArchived: 'read',
      closeArchived: 'read',
      showMoreArchived: 'read',
      revealFolder: 'read',
      dismissNotice: 'read',
      cancelRename: 'read',
      cancelArchive: 'read',
      dismissUndo: 'read',
      retryConnection: 'read',
      openConversation: 'safe',
      newConversation: 'safe',
      forkConversation: 'safe',
      addProject: 'safe',
      removeProject: 'safe',
      startRename: 'safe',
      renameConversation: 'safe',
      archiveConversation: 'safe',
      archiveSelected: 'safe',
      confirmArchive: 'safe',
      undoArchive: 'safe',
      unarchiveConversation: 'safe',
      stopConversation: 'safe',
      setPinned: 'safe',
      unpinAll: 'safe',
      markRead: 'safe',
      markProjectRead: 'safe',
      copyFailed: 'safe',
    },
  },
] as const;

describe('对话树的命令风险（需求 0123）', () => {
  test.each(EXPECTED_RISKS)(
    '$name：每条命令的风险——只动怎么看的 read，开卡、经后台改对话、改项目和置顶的 safe',
    ({ commands, risks }) => {
      expect(risksOf(commands)).toEqual(risks);
    },
  );
});

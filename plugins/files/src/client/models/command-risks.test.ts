import { describe, expect, test } from 'vitest';
import { quickOpenModel } from './quick-open.ts';
import { textFileModel } from './text-file.ts';
import { fileTreeModel } from './tree.ts';

function risksOf(commands: Record<string, { readonly risk: string }>): Record<string, string> {
  return Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.risk]));
}

// 风险按「对应用里的东西（卡片和页签、文件、配置、对话）有什么影响」定，只读窗口只按它拦（需求 0122）：只动怎么看的
// （展开收起、选中、移动焦点、搜索、退出搜索、在访达里显示、记下要拷要剪的）是 read；开页签、换文件夹、改最近打开的
// 是 safe；新建、改名、挪、拷文件是 privileged；移到废纸篓、替换同名项是 destructive。
// 每个模型的每条命令都列在表里，新加的命令没归类就红
const EXPECTED_RISKS = [
  {
    name: '目录树',
    commands: fileTreeModel.commands,
    risks: {
      openFolder: 'safe',
      refresh: 'read',
      collapseAll: 'read',
      setExpanded: 'read',
      clickRow: 'read',
      openRow: 'safe',
      openFocused: 'safe',
      moveFocusBy: 'read',
      moveFocusTo: 'read',
      expandOrEnter: 'read',
      collapseOrLeave: 'read',
      openSearch: 'read',
      setSearchQuery: 'read',
      setSearchContiguous: 'read',
      closeSearch: 'read',
      revealDone: 'read',
      typeToFind: 'read',
      beginCreate: 'privileged',
      beginRename: 'privileged',
      setEditingName: 'read',
      commitEditing: 'privileged',
      cancelEditing: 'read',
      trashSelected: 'destructive',
      revealInFileManager: 'read',
      copyPaths: 'read',
      dismissNotice: 'read',
      copySelected: 'read',
      cutSelected: 'read',
      clearCut: 'read',
      paste: 'privileged',
      dropItems: 'privileged',
      resolveConflict: 'destructive',
      undo: 'privileged',
      forgetRecentFolder: 'safe',
      noteFocused: 'read',
    },
  },
  {
    name: '快速打开',
    commands: quickOpenModel.commands,
    risks: { setQuery: 'read', moveHot: 'read', setHot: 'read', choose: 'safe' },
  },
  {
    name: '看文件',
    commands: textFileModel.commands,
    risks: { reload: 'read', reveal: 'read' },
  },
] as const;

describe('目录树、快速打开、看文件的命令风险（需求 0122）', () => {
  test.each(EXPECTED_RISKS)(
    '$name：每条命令的风险——只动怎么看的 read，开页签、换文件夹 safe，改文件 privileged 或 destructive',
    ({ commands, risks }) => {
      expect(risksOf(commands)).toEqual(risks);
    },
  );
});

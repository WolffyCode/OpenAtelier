import { describe, expect, test } from 'vitest';
import { pickerCommands } from './picker.ts';

function risksOf(commands: Record<string, { readonly risk: string }>): Record<string, string> {
  return Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.risk]));
}

// 风险按「对应用里的东西（卡片和页签、文件、配置、对话）有什么影响」定（需求 0122）：只动怎么看的（换看的目录和电脑、
// 选中、移动焦点、展开收起、筛选、看法和排序、记下要拷要剪的、在文件管理器里显示、取消）是 read，停在哪、看法记进
// 插件状态也一样；交出选中路径的 open、confirm 是 safe；新建、改名、拷、挪文件是 privileged；移到废纸篓、替换同名项是
// destructive。每条命令都列在表里，新加的命令没归类就红
const EXPECTED_RISKS = {
  enter: 'read',
  goUp: 'read',
  goToPlace: 'read',
  reload: 'read',
  goBack: 'read',
  goForward: 'read',
  click: 'read',
  moveFocus: 'read',
  clearSelection: 'read',
  typeAhead: 'read',
  open: 'safe',
  expand: 'read',
  collapse: 'read',
  setExpanded: 'read',
  enterColumn: 'read',
  leaveColumn: 'read',
  setFilter: 'read',
  setQuery: 'read',
  suggest: 'read',
  lookUpPath: 'read',
  completePath: 'read',
  goToPath: 'read',
  setView: 'read',
  setOrder: 'read',
  setShowHidden: 'read',
  setSize: 'read',
  showTag: 'read',
  leaveTag: 'read',
  showIcons: 'read',
  switchHost: 'read',
  createItem: 'privileged',
  rename: 'privileged',
  copyItems: 'read',
  paste: 'privileged',
  resolveConflict: 'destructive',
  duplicate: 'privileged',
  trash: 'destructive',
  copyPath: 'read',
  reveal: 'read',
  confirm: 'safe',
  cancel: 'read',
} as const;

describe('文件选择器的命令风险（需求 0122）', () => {
  test('每条命令的风险——只动怎么看的 read，交出路径 safe，改文件 privileged 或 destructive', () => {
    expect(risksOf(pickerCommands)).toEqual(EXPECTED_RISKS);
  });
});

import { describe, expect, test } from 'vitest';
import { chatModel } from './chat.ts';

function risksOf(commands: Record<string, { readonly risk: string }>): Record<string, string> {
  return Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.risk]));
}

// 风险按「对应用里的东西（卡片和页签、文件、配置、对话）有什么影响」定（技术方案第 9.4 节，需求文档里每条的理由）：
// 只动怎么看的（露出、焦点、展开收起、搜索、列出、拷到系统剪贴板）是 read；改草稿和对话、开新对话是 safe；
// 撤回、停后台任务可能丢东西是 destructive；给 agent 发消息、换模型和模式、批准拒绝回答是 privileged。
// 每条命令都列在表里，新加的命令没归类就红
const EXPECTED_RISKS = [
  {
    name: '对话卡',
    commands: chatModel.commands,
    risks: {
      reveal: 'read',
      settleInputFocus: 'read',
      setDraftText: 'safe',
      setDraftWorkspace: 'safe',
      pickDraftWorkspace: 'safe',
      setChoice: 'privileged',
      cancelSwitch: 'safe',
      send: 'privileged',
      stop: 'safe',
      approve: 'privileged',
      deny: 'privileged',
      answer: 'privileged',
      loadOlder: 'read',
      setExpanded: 'read',
      archive: 'safe',
      refreshProviders: 'read',
      retryConnection: 'read',
      startRename: 'safe',
      cancelRename: 'read',
      rename: 'safe',
      unarchive: 'safe',
      reload: 'safe',
      editQueued: 'safe',
      promoteQueued: 'privileged',
      cancelQueued: 'safe',
      rewind: 'destructive',
      stopBackgroundWork: 'destructive',
      searchFiles: 'read',
      loadCommands: 'read',
      fork: 'safe',
      dropForkHistory: 'safe',
      attachFiles: 'safe',
      attachData: 'safe',
      dropAttachment: 'safe',
      readImage: 'read',
      watchSubagent: 'read',
      dismissSubagents: 'read',
      copyText: 'read',
    },
  },
] as const;

describe('对话卡的命令风险（需求 0124）', () => {
  test.each(EXPECTED_RISKS)(
    '$name：每条命令的风险——只动怎么看的 read，改对话的 safe，可能丢东西的 destructive，等于执行代码的 privileged',
    ({ commands, risks }) => {
      expect(risksOf(commands)).toEqual(risks);
    },
  );
});

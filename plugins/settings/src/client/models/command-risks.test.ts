import { describe, expect, test } from 'vitest';
import { appearanceModel } from './appearance.ts';
import { createGeneralModel } from './general.ts';
import { pluginDetailModel, pluginsListModel } from './plugins.ts';
import { createShortcutGroupModel, shortcutOwnersModel } from './shortcuts.ts';

const APP = { version: '1.2.0-release', api: 1 } as const;

function risksOf(commands: Record<string, { readonly risk: string }>): Record<string, string> {
  return Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.risk]));
}

// 风险按「对应用里的东西（卡片和页签、文件、配置、对话）有什么影响」定：只动怎么看的（露出一行、往右开卡、展开收起改键、
// 开始和停止录键）是 read，改配置的是 privileged，重新加载插件不丢数据是 safe（跟协议的 plugins.reload 一样）。
// 每个模型的每条命令都列在表里，新加的命令没归类就红
const EXPECTED_RISKS = [
  {
    name: '通用',
    commands: createGeneralModel(APP).commands,
    risks: { reveal: 'read', setLanguage: 'privileged', setStartup: 'privileged' },
  },
  {
    name: '外观',
    commands: appearanceModel.commands,
    risks: {
      reveal: 'read',
      setTheme: 'privileged',
      setFont: 'privileged',
      setFontSize: 'privileged',
      resetItems: 'privileged',
    },
  },
  { name: '快捷键速查', commands: shortcutOwnersModel.commands, risks: { open: 'read' } },
  {
    name: '一处的快捷键',
    commands: createShortcutGroupModel('mac').commands,
    risks: {
      reveal: 'read',
      edit: 'read',
      closeEdit: 'read',
      listen: 'read',
      stop: 'read',
      tryKey: 'privileged',
      takeOver: 'privileged',
      removeKey: 'privileged',
      reset: 'privileged',
    },
  },
  {
    name: '已安装列表',
    commands: pluginsListModel.commands,
    risks: { open: 'read', setEnabled: 'privileged' },
  },
  {
    name: '插件详情',
    commands: pluginDetailModel.commands,
    risks: { reveal: 'read', setEnabled: 'privileged', reload: 'safe' },
  },
] as const;

describe('设置的命令风险（需求 0117）', () => {
  test.each(EXPECTED_RISKS)(
    '$name：每条命令的风险——只动怎么看的 read，改配置的 privileged，重新加载 safe',
    ({ commands, risks }) => {
      expect(risksOf(commands)).toEqual(risks);
    },
  );
});

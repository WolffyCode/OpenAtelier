import { describe, expect, test } from 'vitest';
import { appearanceModel } from './appearance.ts';
import { createGeneralModel } from './general.ts';
import { pluginDetailModel, pluginsListModel } from './plugins.ts';
import { createShortcutGroupModel, shortcutOwnersModel } from './shortcuts.ts';

const APP = { version: '1.2.0-release', api: 1 } as const;

function risksOf(commands: Record<string, { readonly risk: string }>): Record<string, string> {
  return Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.risk]));
}

// 风险按「对应用里的东西（卡片和页签、文件、配置、对话）有什么影响」定：只动怎么看的是 read，只读窗口里也能用；
// 改配置的是 privileged。每条命令都列在这里，新加的命令没归类就红
describe('设置的命令风险（需求 0117）', () => {
  test('只动「怎么看」的（露出一行、往右开卡、展开收起改键、开始和停止录键）是 read', () => {
    expect(risksOf(createGeneralModel(APP).commands)).toMatchObject({ reveal: 'read' });
    expect(risksOf(appearanceModel.commands)).toMatchObject({ reveal: 'read' });
    expect(risksOf(shortcutOwnersModel.commands)).toEqual({ open: 'read' });
    expect(risksOf(pluginsListModel.commands)).toMatchObject({ open: 'read' });
    expect(risksOf(pluginDetailModel.commands)).toMatchObject({ reveal: 'read' });
    expect(risksOf(createShortcutGroupModel('mac').commands)).toMatchObject({
      reveal: 'read',
      edit: 'read',
      closeEdit: 'read',
      listen: 'read',
      stop: 'read',
    });
  });

  test('改配置的是 privileged；重新加载插件不丢数据，是 safe（跟协议的 plugins.reload 一样）', () => {
    expect(risksOf(createGeneralModel(APP).commands)).toEqual({
      reveal: 'read',
      setLanguage: 'privileged',
      setStartup: 'privileged',
    });
    expect(risksOf(appearanceModel.commands)).toEqual({
      reveal: 'read',
      setTheme: 'privileged',
      setFont: 'privileged',
      setFontSize: 'privileged',
      resetItems: 'privileged',
    });
    expect(risksOf(createShortcutGroupModel('mac').commands)).toEqual({
      reveal: 'read',
      edit: 'read',
      closeEdit: 'read',
      listen: 'read',
      stop: 'read',
      tryKey: 'privileged',
      takeOver: 'privileged',
      removeKey: 'privileged',
      reset: 'privileged',
    });
    expect(risksOf(pluginsListModel.commands)).toEqual({ open: 'read', setEnabled: 'privileged' });
    expect(risksOf(pluginDetailModel.commands)).toEqual({
      reveal: 'read',
      setEnabled: 'privileged',
      reload: 'safe',
    });
  });
});

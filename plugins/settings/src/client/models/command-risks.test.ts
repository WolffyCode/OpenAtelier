import { commandRisksOf } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { appearanceModelOf } from './appearance.ts';
import { createAboutConfirmModel, createAboutModel, createInstallTracker } from './about.ts';
import { createFontChoiceModel, fontsModelOf } from './fonts.ts';
import { createGeneralModel } from './general.ts';
import { createHostOverviewModel } from './host-overview.ts';
import {
  pluginDetailModelOf,
  pluginLogModelOf,
  pluginsListModelOf,
  pluginStepModelOf,
} from './plugins.ts';
import { shortcutsModelOf } from './shortcuts.ts';
import { stubLinks } from './testing.ts';

const APP = { version: '1.2.0-release', api: 1 } as const;
const LINKS = stubLinks();

// 风险按「对应用里的东西（卡片和页签、文件、配置、对话）有什么影响」定：只动怎么看的（露出一行、往下开一层、开始和收起改键、
// 滤这一页）是 read，改配置的是 privileged。
// 每个模型的每条命令都列在表里，新加的命令没归类就红
const EXPECTED_RISKS = [
  {
    name: '通用',
    model: createGeneralModel(),
    risks: {
      reveal: 'read',
      copyConfigKey: 'read',
      setLanguage: 'privileged',
      setStartup: 'privileged',
      resetItems: 'privileged',
    },
  },
  {
    name: '外观',
    model: appearanceModelOf(LINKS.appearance),
    risks: {
      reveal: 'read',
      copyConfigKey: 'read',
      setTheme: 'privileged',
      resetItems: 'privileged',
    },
  },
  {
    name: '外观 › 字体',
    model: fontsModelOf(LINKS.appearance),
    risks: {
      reveal: 'read',
      copyConfigKey: 'read',
      setFontSize: 'privileged',
      chooseFont: 'read',
      resetItems: 'privileged',
    },
  },
  {
    name: '挑字体',
    model: createFontChoiceModel(),
    risks: { reveal: 'read', setFont: 'privileged' },
  },
  {
    name: '关于',
    model: createAboutModel({
      app: APP,
      appUpdate: LINKS.appUpdate,
      hosts: LINKS.hosts,
      install: createInstallTracker(),
    }),
    risks: {
      reveal: 'read',
      check: 'safe',
      download: 'safe',
      cancelDownload: 'safe',
      retry: 'safe',
      skip: 'safe',
      dismiss: 'safe',
      revealApp: 'safe',
      openReleases: 'safe',
      dismissRefusal: 'read',
      copyVersion: 'read',
      confirm: 'read',
    },
  },
  {
    name: '主机概览',
    model: createHostOverviewModel({
      hosts: LINKS.hosts,
      pluginMarket: LINKS.pluginMarket,
      appVersion: APP.version,
      openAbout: () => Promise.resolve(),
      openPluginDetail: () => Promise.resolve(),
    }),
    risks: {
      reveal: 'read',
      revealData: 'safe',
      copyDiagnostics: 'read',
      openAbout: 'read',
      openBackend: 'read',
    },
  },
  {
    name: '关于的确认',
    model: createAboutConfirmModel({
      appUpdate: LINKS.appUpdate,
      install: createInstallTracker(),
      back: LINKS.back,
    }),
    risks: { reveal: 'read', go: 'privileged', cancel: 'read' },
  },
  {
    name: '快捷键',
    model: shortcutsModelOf('mac', LINKS.shortcuts),
    risks: {
      reveal: 'read',
      edit: 'read',
      closeEdit: 'read',
      listen: 'read',
      tryKey: 'privileged',
      takeOver: 'privileged',
      removeKey: 'privileged',
      reset: 'privileged',
      resetAll: 'privileged',
      filter: 'read',
      findByKey: 'read',
      filterByKey: 'read',
    },
  },
  // 「插件」页签（需求 0257）：装、更新、停用、导入、确认改插件是 privileged，卸载 destructive，重新加载、拷贝 safe；
  // 切页、筛选、往下开一层、展开收起、关提示、取消一次还没换上的操作是 read
  {
    name: '插件列表',
    model: pluginsListModelOf(LINKS.pluginMarket),
    risks: {
      setPage: 'read',
      setInstalledFilters: 'read',
      setMarketFilters: 'read',
      check: 'read',
      updateAll: 'privileged',
      runCardAction: 'privileged',
      confirmDisable: 'privileged',
      cancelDisable: 'read',
      runNoticeAction: 'privileged',
      dismissNotice: 'read',
      dismissUninstalled: 'read',
      restoreBundled: 'privileged',
      openDetail: 'read',
      openImport: 'read',
      copyVersions: 'safe',
    },
  },
  {
    name: '插件详情',
    model: pluginDetailModelOf(LINKS.pluginMarket),
    risks: {
      reveal: 'read',
      install: 'privileged',
      update: 'privileged',
      reinstall: 'privileged',
      rollback: 'privileged',
      restoreBundled: 'privileged',
      setEnabled: 'privileged',
      confirmDisable: 'privileged',
      cancelDisable: 'read',
      reload: 'safe',
      openLog: 'read',
      runNoticeAction: 'privileged',
      dismissNotice: 'read',
      startUninstall: 'destructive',
      setTrashData: 'read',
      confirmUninstall: 'destructive',
      cancelUninstall: 'read',
    },
  },
  {
    name: '插件步骤卡',
    model: pluginStepModelOf(LINKS.pluginMarket),
    risks: {
      reveal: 'read',
      setPath: 'read',
      importLocal: 'privileged',
      setChecked: 'read',
      confirm: 'privileged',
      cancel: 'read',
      retry: 'privileged',
      pickAgain: 'read',
      openDetail: 'read',
    },
  },
  {
    name: '插件日志',
    model: pluginLogModelOf(LINKS.pluginMarket),
    risks: { reveal: 'read', refresh: 'read', copy: 'safe' },
  },
] as const;

describe('设置的命令风险（需求 0117）', () => {
  test.each(EXPECTED_RISKS)(
    '$name：每条命令的风险——只动怎么看的 read，改配置的 privileged',
    ({ model, risks }) => {
      expect(commandRisksOf(model)).toEqual(risks);
    },
  );
});

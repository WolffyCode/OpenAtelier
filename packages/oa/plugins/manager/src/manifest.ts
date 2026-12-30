import { pluginMarketPage, pluginsPage, points, type PluginManifest } from '@openatelier/contracts-plugin'

export const managerPage = pluginsPage
export const managerTabs = { installed: managerPage + '.installed', market: pluginMarketPage } as const

export const managerManifest: PluginManifest = {
  id: 'oa:manager', name: '界面插件', version: '1.0.0', icon: { glyph: 'lucide/puzzle', color: 'graphite' },
  author: 'WolffyCode', source: 'https://github.com/WolffyCode/OpenAtelier',
  description: '看装了哪些插件，装、停、卸载，和选用哪一个。', permissions: [], apis: [],
  contributes: [{
    kind: 'settings', id: managerPage, point: points.settings, group: 'system', order: 50, opensFirstChild: true,
    pages: [{ id: managerTabs.installed, label: '已安装', isTab: true }, { id: managerTabs.market, label: '插件市场', isTab: true }],
  }],
}

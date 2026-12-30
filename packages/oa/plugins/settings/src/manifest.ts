import { aboutPage, points, type PluginManifest } from '@openatelier/contracts-plugin'

export const worksPage = aboutPage + '.works'
/** The rows of the about page, for the search. */
export const aboutRows = { version: 'version', source: 'source', license: 'license', works: 'works', quit: 'quit' } as const

/** The panel. A user plugin can draw another one. */
export const settingsManifest: PluginManifest = {
  id: 'oa:settings', name: '设置', version: '1.0.0', icon: { glyph: 'general/settings', color: 'graphite' },
  author: 'WolffyCode', source: 'https://github.com/WolffyCode/OpenAtelier',
  description: '就是现在这个窗口', permissions: [], apis: [],
  contributes: [{ kind: 'view', id: points.settingsView, point: points.settingsView, label: '设置面板' }],
}

/**
 * The application itself: what opens the settings, and its page there. It has its own identity, because who draws a view
 * of a plugin needs every permission of that plugin's core, and nobody else can have this one.
 */
export const settingsCoreManifest: PluginManifest = {
  id: 'oa:app', name: 'OpenAtelier', version: '1.0.0',
  icon: { glyph: 'lucide/info', color: 'graphite' }, permissions: ['oa:app.manage'], apis: [],
  contributes: [
    { kind: 'action', id: points.openSettings, point: points.openSettings },
    {
      kind: 'settings', id: aboutPage, point: points.settings, label: '关于', group: 'system', order: 80,
      pages: [{ id: worksPage, label: '用到的开源软件', isUnlisted: true }],
      rows: [
        { anchor: aboutRows.version, words: ['版本', '更新', '升级'] }, { anchor: aboutRows.source, words: ['源码'] },
        { anchor: aboutRows.license, words: ['许可'] }, { anchor: aboutRows.quit, words: ['退出'] },
      ],
    },
  ],
}

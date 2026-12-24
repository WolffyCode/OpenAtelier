/** What the settings list, open, fold and find, without drawing them. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostEntry, HostId } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGES } from '../src/contract.ts'
import { zh, type SettingsLocaleKey } from '../src/client/locales.ts'
import { builtInPages } from '../src/client/pages.ts'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import { SettingsModel } from '../src/client/settings-model.ts'

const words = (key: SettingsLocaleKey): string => zh[key]

function makeModel(stored: unknown = []) {
  const folded = createSnapshotStore<unknown>(stored)
  const ownHostId = brandString<HostId>('mac')
  const hosts = createSnapshotStore<readonly HostEntry[]>([])
  const model = new SettingsModel({ hosts, ownHostId, groupLabel: group => words(`group.${group}`), folded, icons: new PluginIconRegistry() })
  for (const page of builtInPages(words)) model.register(page)
  const view = () => model.view.getSnapshot()
  /** The tree as it is read: each name behind as many dots as its level is deep. */
  const tree = () => view().rows.map(row => '·'.repeat(row.level - 1) + row.label)
  const current = () => view().rows.filter(row => row.isCurrent).map(row => row.label)
  return { model, folded, view, tree, current }
}

const SYSTEM = ['系统', '·通用', '·通知', '·画布设计', '·外观', '··字体', '·快捷键', '·界面插件', '··已安装', '··插件市场', '·关于']
const COMPONENTS = ['组件', '·对话', '·目录树']
const HOST = ['主机', '·概览', '·模型和 CLI', '·agent 插件', '··已安装', '··插件市场']

it('lists the three groups unfolded and starts on the general page', () => {
  const { model, tree, current, view } = makeModel()
  model.open()
  expect(tree()).toEqual([...SYSTEM, ...COMPONENTS, ...HOST])
  expect(current()).toEqual(['通用'])
  expect(view()).toMatchObject({ isOpen: true, pageId: 'general', hostId: 'mac' })
})

it('says the way to each page', () => {
  const { model, view } = makeModel()
  const shown = (id: string) => {
    model.open(id)
    return view().path.map(step => step.pageId === undefined ? `(${step.label})` : step.label)
  }
  expect(shown(SETTINGS_PAGES.fonts)).toEqual(['(系统)', '外观', '字体'])
  // Its two pages are turned with tabs of their own, so the way ends above them.
  expect(shown(SETTINGS_PAGES.uiPluginsMarket)).toEqual(['(系统)', '(界面插件)'])
  expect(shown(SETTINGS_PAGES.files)).toEqual(['(组件)', '目录树'])
  expect(shown(SETTINGS_PAGES.agentPluginsMarket)).toEqual(['(主机)', '(agent 插件)', '插件市场'])
})

it('opens the first page under one that has nothing of its own', () => {
  const { model, view } = makeModel()
  model.open(SETTINGS_PAGES.agentPlugins)
  expect(view().pageId).toBe(SETTINGS_PAGES.agentPluginsInstalled)
})

it('folds without turning the page, marks the row left in its place, and keeps it folded', () => {
  const { model, folded, tree, current } = makeModel()
  model.open(SETTINGS_PAGES.fonts)
  model.toggle('page/appearance')
  expect(tree()).not.toContain('··字体')
  expect(current()).toEqual(['外观'])
  model.toggle('group/system')
  expect(tree()).toEqual(['系统', ...COMPONENTS, ...HOST])
  expect(current()).toEqual(['系统'])
  expect(makeModel(folded.getSnapshot()).tree()).toEqual(['系统', ...COMPONENTS, ...HOST])
  model.toggle('group/system')
  expect(tree()).toContain('·外观')
  expect(tree()).not.toContain('··字体')
})

it('unfolds the way to a page that is opened', () => {
  const { model, tree, current } = makeModel(['group/system', 'page/appearance', 'group/host'])
  model.open(SETTINGS_PAGES.fonts)
  expect(current()).toEqual(['字体'])
  expect(tree()).toEqual([...SYSTEM, ...COMPONENTS, '主机'])
})

it('comes back as it was left, with the page shown still folded away', () => {
  const { model, tree, current, view } = makeModel()
  model.open(SETTINGS_PAGES.fonts)
  model.toggle('page/appearance')
  model.close()
  model.open()
  expect(view().pageId).toBe(SETTINGS_PAGES.fonts)
  expect(tree()).not.toContain('··字体')
  expect(current()).toEqual(['外观'])
})

it('finds names in folded groups with what they are under, and lists all again once one opens', () => {
  const { model, view, tree } = makeModel(['group/system'])
  model.open(SETTINGS_PAGES.chat)
  model.search('插件')
  expect(tree()).toEqual(['系统', '·界面插件', '··插件市场', '主机', '·agent 插件', '··插件市场'])
  expect(view().rows.filter(row => row.isFound).map(row => row.label)).toEqual(['界面插件', '插件市场', 'agent 插件', '插件市场'])
  model.toggle('group/host')
  expect(tree()).toHaveLength(6)
  model.search('代理')
  expect(view().rows).toEqual([])
  expect(view().pageId).toBe(SETTINGS_PAGES.chat)
  model.open(SETTINGS_PAGES.models)
  expect(view().query).toBe('')
  expect(tree()).toEqual(['系统', ...COMPONENTS, ...HOST])
})

it('lists the page of a plugin while it is registered, and turns to the first page when the one shown leaves', () => {
  const { model, tree, view } = makeModel()
  const release = model.register({ id: 'fixture.browser', group: 'components', look: { icon: 'g-globe' }, label: () => '浏览器', order: 1000 })
  const releaseUnder = model.register({ id: 'fixture.browser.data', parent: 'fixture.browser', label: () => '网站数据' })
  expect(tree()).toEqual([...SYSTEM, ...COMPONENTS, '·浏览器', '··网站数据', ...HOST])
  model.open('fixture.browser.data')
  expect(view().pageId).toBe('fixture.browser.data')
  release()
  expect(tree()).toEqual([...SYSTEM, ...COMPONENTS, ...HOST])
  expect(view().pageId).toBe('general')
  releaseUnder()
})

it('shows a page asked for before it is listed once it is, and refuses a second page of one id', () => {
  const { model, view } = makeModel()
  model.open('fixture.late')
  expect(view().pageId).toBe('general')
  const page = { id: 'fixture.late', group: 'components', look: { icon: 'g-note' }, label: () => 'Late' } as const
  model.register(page)
  expect(view().pageId).toBe('fixture.late')
  expect(() => model.register(page)).toThrow(expect.objectContaining({ code: 'OA_SETTINGS_PAGE_EXISTS' }))
})

it('folds nothing for what this computer kept in another form', () => {
  expect(makeModel({ system: true }).tree()).toEqual([...SYSTEM, ...COMPONENTS, ...HOST])
  expect(makeModel([1, null, 'group/host']).tree()).toEqual([...SYSTEM, ...COMPONENTS, '主机'])
})

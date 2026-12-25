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

const SYSTEM = ['系统', '·通用', '·通知', '·画布设计', '·外观', '·快捷键', '·界面插件', '··已安装', '··插件市场', '·关于']
/** The same with 界面插件 folded. */
const SYSTEM_FOLDED = SYSTEM.filter(row => !row.startsWith('··'))
const COMPONENTS = ['组件', '·对话', '·目录树', '·终端']
const HOST = ['主机', '·概览', '·模型与 CLI', '·agent 市场', '·agent 角色', '·agent 预设', '·用量统计']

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
  expect(shown(SETTINGS_PAGES.appearance)).toEqual(['(系统)', '外观'])
  // Its two pages are turned with tabs of their own, so the way ends above them.
  expect(shown(SETTINGS_PAGES.uiPluginsMarket)).toEqual(['(系统)', '(界面插件)'])
  expect(shown(SETTINGS_PAGES.files)).toEqual(['(组件)', '目录树'])
  expect(shown(SETTINGS_PAGES.agentMarketInstalled)).toEqual(['(主机)', 'agent 市场'])
  // Both sides of a page whose other side is not listed have its name over them.
  expect(view().isUnderPage).toBe(false)
})

it('opens the first page under one that has nothing of its own', () => {
  const { model, view } = makeModel()
  model.open(SETTINGS_PAGES.uiPlugins)
  expect(view().pageId).toBe(SETTINGS_PAGES.uiPluginsInstalled)
})

it('folds without turning the page, marks the row left in its place, and keeps it folded', () => {
  const { model, folded, tree, current } = makeModel()
  model.open(SETTINGS_PAGES.uiPluginsInstalled)
  model.toggle('page/ui-plugins')
  expect(tree()).toEqual([...SYSTEM_FOLDED, ...COMPONENTS, ...HOST])
  expect(current()).toEqual(['界面插件'])
  model.toggle('group/system')
  expect(tree()).toEqual(['系统', ...COMPONENTS, ...HOST])
  expect(current()).toEqual(['系统'])
  expect(makeModel(folded.getSnapshot()).tree()).toEqual(['系统', ...COMPONENTS, ...HOST])
  model.toggle('group/system')
  expect(tree()).toEqual([...SYSTEM_FOLDED, ...COMPONENTS, ...HOST])
})

it('unfolds the way to a page that is opened', () => {
  const { model, tree, current } = makeModel(['group/system', 'page/ui-plugins', 'group/host'])
  model.open(SETTINGS_PAGES.uiPluginsInstalled)
  expect(current()).toEqual(['已安装'])
  expect(tree()).toEqual([...SYSTEM, ...COMPONENTS, '主机'])
})

it('comes back as it was left, with the page shown still folded away', () => {
  const { model, tree, current, view } = makeModel()
  model.open(SETTINGS_PAGES.uiPluginsInstalled)
  model.toggle('page/ui-plugins')
  model.close()
  model.open()
  expect(view().pageId).toBe(SETTINGS_PAGES.uiPluginsInstalled)
  expect(tree()).toEqual([...SYSTEM_FOLDED, ...COMPONENTS, ...HOST])
  expect(current()).toEqual(['界面插件'])
})

it('finds names in folded groups with what they are under, and lists all again once one opens', () => {
  const { model, view, tree } = makeModel(['group/system'])
  model.open(SETTINGS_PAGES.chat)
  model.search('市场')
  expect(tree()).toEqual(['系统', '·界面插件', '··插件市场', '主机', '·agent 市场'])
  expect(view().rows.filter(row => row.isFound).map(row => row.label)).toEqual(['插件市场', 'agent 市场'])
  model.toggle('group/host')
  expect(tree()).toHaveLength(5)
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

it('finds a page by its rows, and lights up the row it was found by', () => {
  const { model, view, tree } = makeModel()
  const release = model.describeRows(SETTINGS_PAGES.terminal, () => [
    { anchor: 'size', words: ['终端字号', 'size'] }, { anchor: 'font', words: ['终端字体', 'nerd font'] },
  ])
  model.open()
  model.search('NERD')
  expect(tree()).toEqual(['组件', '·终端'])
  model.open(SETTINGS_PAGES.terminal)
  expect(view()).toMatchObject({ pageId: SETTINGS_PAGES.terminal, askedRow: { anchor: 'font' }, query: '' })
  model.search('终端')
  model.open(SETTINGS_PAGES.terminal)
  expect(view().askedRow).toBeUndefined()
  release()
  model.search('nerd')
  expect(view().rows).toEqual([])
})

it('asks for a row again each time, and for none once the panel closed', () => {
  const { model, view } = makeModel()
  model.open(SETTINGS_PAGES.appearance, 'codeFontSize')
  const first = view().askedRow
  model.open(SETTINGS_PAGES.appearance, 'codeFontSize')
  expect(view().askedRow).toEqual(first)
  expect(view().askedRow).not.toBe(first)
  model.close()
  model.open()
  expect(view()).toMatchObject({ pageId: SETTINGS_PAGES.appearance })
  expect(view().askedRow).toBeUndefined()
})

it('asks before the user leaves a page that holds on, and leaves once they agree', () => {
  const { model } = makeModel()
  model.open(SETTINGS_PAGES.models)
  const asked: (() => void)[] = []
  const letGo = model.hold((leave) => { asked.push(leave) })
  model.open(SETTINGS_PAGES.models)
  expect(asked).toHaveLength(0)
  model.open(SETTINGS_PAGES.general)
  model.close()
  expect([asked.length, model.view.getSnapshot().pageId, model.view.getSnapshot().isOpen]).toEqual([2, SETTINGS_PAGES.models, true])
  asked[0]?.()
  expect(model.view.getSnapshot().pageId).toBe(SETTINGS_PAGES.general)
  model.hold((leave) => { asked.push(leave) })
  letGo()
  model.close()
  expect([asked.length, model.view.getSnapshot().isOpen]).toEqual([3, true])
})

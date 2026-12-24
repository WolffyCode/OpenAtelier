// @vitest-environment jsdom
/** What components take from the public appearance settings and set for themselves: the values, the writes and the refusals. */
import { Context } from '@deepseek-ai/cordis'
import { stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { AppearanceRuntime, ThemeRuntime, type AppearanceComponent, type InheritedItem, type ThemeSettings } from '@deepseek-ai/dsh-client-ui-theme/client'
import { expect, it, vi } from 'vitest'

const STORED: ThemeSettings = {
  preference: 'dark', allowedPreferences: ['dark'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 12, textFontFamily: '', codeFontFamily: '',
  codeTheme: 'one-dark-pro-flat', codeLineNumbers: true, codeWrap: false, overrides: {},
}
const CHAT: AppearanceComponent = {
  id: 'openatelier.chat', label: () => 'Chat', settingsPage: 'chat', items: ['textFontSize', 'codeTheme', 'codeFontFamily', 'codeFontSize', 'codeLineNumbers', 'codeWrap'],
}
const TERMINAL: AppearanceComponent = { id: 'openatelier.terminal', label: () => 'Terminal', settingsPage: 'terminal', items: ['codeFontFamily', 'codeFontSize'] }

function make(stored: Partial<ThemeSettings> = {}) {
  const host = stubConfigForm<ThemeSettings>()
  host.publish({ status: 'ready', value: { ...STORED, ...stored }, revision: 1, writable: true })
  const ctx = new Context()
  const theme = new ThemeRuntime(ctx, host.scope)
  const appearance = new AppearanceRuntime(ctx, theme)
  appearance.register(CHAT)
  appearance.register(TERMINAL)
  /** The Host stores what the last write asked for. */
  const store = (section: Partial<ThemeSettings>) => { host.publish({ value: { ...STORED, ...section }, revision: 2 }) }
  return { appearance, host, store, theme }
}

it('follows the public value until the component has its own, and again after it is dropped', () => {
  const { appearance, theme, host } = make()
  expect(appearance.read('openatelier.chat', 'codeFontSize')).toEqual({ value: 12, isOwn: false, publicValue: 12 })
  void theme.setFontSize('code', 14)
  expect(appearance.read('openatelier.chat', 'codeFontSize')).toEqual({ value: 14, isOwn: false, publicValue: 14 })
  void appearance.set('openatelier.chat', 'codeFontSize', 13)
  expect(host.mutate).toHaveBeenLastCalledWith([{ op: 'set', path: ['overrides', 'openatelier.chat', 'codeFontSize'], value: 13 }])
  void theme.setFontSize('code', 16)
  expect(appearance.read('openatelier.chat', 'codeFontSize')).toEqual({ value: 13, isOwn: true, publicValue: 16 })
  expect(appearance.read('openatelier.terminal', 'codeFontSize').value).toBe(16)
  void appearance.follow('openatelier.chat', 'codeFontSize')
  expect(appearance.read('openatelier.chat', 'codeFontSize')).toEqual({ value: 16, isOwn: false, publicValue: 16 })
})

it('drops the component with its last own value, and only the one item before that', () => {
  const { appearance, host, theme } = make({ overrides: { 'openatelier.chat': { codeFontSize: 13, codeWrap: true } } })
  void appearance.follow('openatelier.chat', 'codeWrap')
  expect(host.mutate).toHaveBeenLastCalledWith([{ op: 'unset', path: ['overrides', 'openatelier.chat', 'codeWrap'] }])
  void appearance.follow('openatelier.chat', 'codeFontSize')
  expect(host.mutate).toHaveBeenLastCalledWith([{ op: 'unset', path: ['overrides', 'openatelier.chat'] }])
  expect(theme.getTheme().overrides).toEqual({})
})

it('keeps a value that equals the public one as the component\'s own', () => {
  const { appearance, theme } = make()
  void appearance.set('openatelier.chat', 'codeFontSize', 12)
  void theme.setFontSize('code', 18)
  expect(appearance.read('openatelier.chat', 'codeFontSize')).toEqual({ value: 12, isOwn: true, publicValue: 18 })
})

it('puts only the component\'s own values over the page\'s, and names the built-in font where the page has another', () => {
  const { appearance, theme } = make()
  const look = appearance.look('openatelier.chat')
  expect(look.getSnapshot()).toMatchObject({ variables: {}, code: { theme: 'one-dark-pro-flat', lineNumbers: true, wrap: false } })
  void theme.setFontFamily('code', 'Menlo')
  void appearance.set('openatelier.chat', 'codeFontFamily', '')
  void appearance.set('openatelier.chat', 'textFontSize', 16)
  void appearance.set('openatelier.chat', 'codeTheme', 'github-dark')
  expect(look.getSnapshot().variables).toEqual({
    '--dsh-content-font-size': '16px', '--dsh-font-family-code': 'var(--dsh-font-family-code-default)',
  })
  expect(look.getSnapshot().code.theme).toBe('github-dark')
})

it('tells a component of changes to what it draws by, and of nothing else', () => {
  const { appearance, theme } = make()
  const changed = vi.fn()
  const stop = appearance.subscribe('openatelier.terminal', changed)
  void theme.setFontSize('interface', 15)
  void appearance.set('openatelier.chat', 'codeFontSize', 13)
  expect(changed).not.toHaveBeenCalled()
  void theme.setFontSize('code', 15)
  void appearance.set('openatelier.terminal', 'codeFontFamily', 'MesloLGS NF')
  expect(changed).toHaveBeenCalledTimes(2)
  expect(appearance.read('openatelier.terminal', 'codeFontFamily').value).toBe('"MesloLGS NF"')
  stop()
  void theme.setFontSize('code', 16)
  expect(changed).toHaveBeenCalledTimes(2)
})

it('follows what another window stored', () => {
  const { appearance, store } = make()
  const changed = vi.fn()
  appearance.subscribe('openatelier.chat', changed)
  store({ overrides: { 'openatelier.chat': { codeFontSize: 15 } } })
  expect(changed).toHaveBeenCalledOnce()
  expect(appearance.read('openatelier.chat', 'codeFontSize')).toEqual({ value: 15, isOwn: true, publicValue: 12 })
})

it('says whether a value was saved, and goes back to the stored one if not', async () => {
  const { appearance, host } = make()
  host.mutate.mockResolvedValueOnce(false)
  await expect(appearance.set('openatelier.chat', 'codeFontSize', 13)).resolves.toBe(false)
  expect(appearance.read('openatelier.chat', 'codeFontSize').isOwn).toBe(false)
})

it('refuses unknown components, items a component did not name, the window\'s own items and values out of range', () => {
  const { appearance, host } = make()
  expect(() => appearance.read('someone.else', 'codeFontSize')).toThrow('not registered')
  expect(() => appearance.set('openatelier.terminal', 'codeTheme', 'github-dark')).toThrow('does not draw by "codeTheme"')
  expect(() => appearance.set('openatelier.chat', 'interfaceFontSize' as InheritedItem, 12)).toThrow('does not draw by')
  expect(() => appearance.set('openatelier.chat', 'codeFontSize', 21)).toThrow('no value for codeFontSize')
  expect(() => appearance.register({ ...CHAT })).toThrow('registered already')
  expect(host.mutate).not.toHaveBeenCalled()
})

it('lists who set an item, leaves out a component that is gone, and has its value back with it', () => {
  const { appearance } = make({ overrides: { 'openatelier.chat': { codeFontSize: 13 }, 'example.notes': { codeFontSize: 11 } } })
  expect(appearance.deviations('codeFontSize')).toEqual([{ id: 'openatelier.chat', label: 'Chat', settingsPage: 'chat', value: 13 }])
  const notes: AppearanceComponent = { id: 'example.notes', label: () => 'Notes', items: ['codeFontSize'] }
  const dispose = appearance.register(notes)
  expect(appearance.deviations('codeFontSize').map(({ id, value }) => [id, value])).toEqual([['openatelier.chat', 13], ['example.notes', 11]])
  const look = appearance.look('example.notes')
  dispose()
  expect(appearance.deviations('codeFontSize')).toHaveLength(1)
  expect(look.getSnapshot().values.codeFontSize).toBe(11)
  appearance.register(notes)
  expect(appearance.read('example.notes', 'codeFontSize').isOwn).toBe(true)
})

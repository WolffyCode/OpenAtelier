import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resolveDesktopLocale } from '../src/locale.ts'
import { DesktopTray } from '../src/tray.ts'

const native = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  const trays: FakeTray[] = []
  class FakeTray extends EventEmitter {
    readonly setToolTip = vi.fn()
    readonly popUpContextMenu = vi.fn()
    readonly destroy = vi.fn()
    constructor(readonly image: unknown) { super(); trays.push(this) }
  }
  const menus: MenuItemConstructorOptions[][] = []
  const setTemplateImage = vi.fn()
  return {
    trays, FakeTray, menus, setTemplateImage,
    createFromPath: vi.fn((path: string) => ({ path, setTemplateImage })),
    buildFromTemplate: vi.fn((template: MenuItemConstructorOptions[]) => { menus.push(template); return { template } }),
  }
})
vi.mock('electron', () => ({
  Tray: native.FakeTray,
  nativeImage: { createFromPath: native.createFromPath },
  Menu: { buildFromTemplate: native.buildFromTemplate },
}))

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { native.trays.length = 0; native.menus.length = 0; vi.clearAllMocks(); vi.useRealTimers() })

function setup({ locale = 'en', platform = 'darwin' }: { locale?: string; platform?: NodeJS.Platform } = {}) {
  let current = resolveDesktopLocale(locale)
  const open = vi.fn()
  const quit = vi.fn()
  const countRunningChats = vi.fn<() => Promise<number | undefined>>(() => Promise.resolve(2))
  const tray = new DesktopTray({
    iconPath: '/app/icon', platform, locale: () => current, countRunningChats, open, quit,
    settingsItem: label => ({ label, id: 'settings' }),
  })
  const icon = native.trays[0]!
  const press = async (event: 'click' | 'right-click') => {
    icon.emit(event)
    await vi.advanceTimersByTimeAsync(0)
  }
  return { tray, open, quit, countRunningChats, icon, press, setLocale: (next: string) => { current = resolveDesktopLocale(next) } }
}

function labels(menu: MenuItemConstructorOptions[]): (string | undefined)[] {
  return menu.map(item => item.type === 'separator' ? 'separator' : item.label)
}

it('opens a menu from the menu bar that says what runs and leads to the window, the settings and quitting', async () => {
  const f = setup()
  expect(native.setTemplateImage).toHaveBeenCalledWith(true)
  expect(f.icon.setToolTip).toHaveBeenCalledWith('DeepSeek Harness')
  await f.press('click')
  const menu = native.menus[0]!
  expect(labels(menu)).toEqual([
    'Running conversations: 2', 'separator', 'Open DeepSeek Harness', 'Settings…', 'separator', 'Quit DeepSeek Harness',
  ])
  expect(menu[0]!.enabled).toBe(false)
  expect(f.icon.popUpContextMenu).toHaveBeenCalledWith({ template: menu })
  expect(f.open).not.toHaveBeenCalled()
  ;(menu[2] as { click: () => void }).click()
  ;(menu[5] as { click: () => void }).click()
  expect(f.open).toHaveBeenCalledOnce()
  expect(f.quit).toHaveBeenCalledOnce()
})

it('says when nothing runs, and says nothing when nobody can tell', async () => {
  const f = setup({ locale: 'zh' })
  f.countRunningChats.mockResolvedValue(0)
  await f.press('click')
  expect(labels(native.menus[0]!)[0]).toBe('没有对话在跑')
  f.countRunningChats.mockRejectedValue(new Error('Host is gone'))
  await f.press('right-click')
  expect(labels(native.menus[1]!)[0]).toBe('打开 DeepSeek Harness')
})

it('opens the menu without waiting long for the count, and only once', async () => {
  const f = setup()
  f.countRunningChats.mockReturnValue(new Promise(() => {}))
  await f.press('click')
  await f.press('click')
  expect(native.menus).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(300)
  expect(native.menus).toHaveLength(1)
  expect(labels(native.menus[0]!)[0]).toBe('Open DeepSeek Harness')
})

it('opens the window on a click in the Windows tray and the menu on a right click', async () => {
  const f = setup({ platform: 'win32' })
  expect(native.setTemplateImage).not.toHaveBeenCalled()
  await f.press('click')
  expect(f.open).toHaveBeenCalledOnce()
  expect(native.menus).toHaveLength(0)
  await f.press('right-click')
  expect(native.menus).toHaveLength(1)
})

it('follows the locale until it is disposed, and opens nothing afterwards', async () => {
  const f = setup()
  f.setLocale('zh')
  f.tray.relabel()
  expect(f.icon.setToolTip).toHaveBeenCalledTimes(2)
  await f.press('click')
  expect(labels(native.menus[0]!)).toContain('退出 DeepSeek Harness')
  f.icon.emit('click')
  f.tray.dispose()
  f.tray.dispose()
  await vi.advanceTimersByTimeAsync(0)
  f.tray.relabel()
  expect(f.icon.destroy).toHaveBeenCalledOnce()
  expect(f.icon.popUpContextMenu).toHaveBeenCalledOnce()
  expect(f.icon.setToolTip).toHaveBeenCalledTimes(2)
})

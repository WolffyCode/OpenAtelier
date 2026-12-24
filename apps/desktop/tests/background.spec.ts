import { expect, it, vi } from 'vitest'
import type { DesktopBackgroundState } from '@openatelier/settings-general/types'
import { DesktopBackground, type DesktopBackgroundOptions } from '../src/background.ts'

type LoginItem = ReturnType<DesktopBackgroundOptions['app']['getLoginItemSettings']>

function setup(options: Partial<Pick<DesktopBackgroundOptions, 'canOpenAtLogin' | 'keepsRunning' | 'saveKeepsRunning'>> = {}) {
  const item: LoginItem = {
    openAtLogin: false, wasOpenedAtLogin: false,
    status: 'not-found', executableWillLaunchAtLogin: false, launchItems: [],
  }
  const app = {
    getLoginItemSettings: () => item,
    setLoginItemSettings: vi.fn(({ openAtLogin = false }: { openAtLogin?: boolean }) => {
      item.openAtLogin = openAtLogin
      item.status = openAtLogin ? 'enabled' : 'not-registered'
    }),
  }
  const seen: DesktopBackgroundState[] = []
  const create = () => new DesktopBackground({
    app, canOpenAtLogin: true, keepsRunning: true, saveKeepsRunning: () => Promise.resolve(),
    onChange: (state) => { seen.push(state) }, ...options,
  })
  return { item, app, seen, create }
}

it('registers with the system and tells of it', () => {
  const { app, seen, create } = setup()
  const background = create()
  expect(background.state).toEqual({ openAtLogin: 'off', keepsRunning: true })
  background.setOpenAtLogin(true)
  expect(app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true })
  expect(seen).toEqual([{ openAtLogin: 'on', keepsRunning: true }])
})

it('refuses when the system did not take the change', () => {
  const { app, seen, create } = setup()
  app.setLoginItemSettings.mockImplementation(() => {})
  expect(() => { create().setOpenAtLogin(true) }).toThrow('did not take the change')
  expect(seen).toEqual([])
})

it('follows what the user does in the system settings, telling only of changes', () => {
  const { item, seen, create } = setup()
  item.openAtLogin = true
  const background = create()
  background.refresh()
  item.openAtLogin = false
  item.status = 'requires-approval'
  background.refresh()
  expect(seen).toEqual([{ openAtLogin: 'needs-approval', keepsRunning: true }])
})

it('cannot be registered where the application is not installed', () => {
  const { app, create } = setup({ canOpenAtLogin: false })
  const background = create()
  expect(background.state.openAtLogin).toBe('unavailable')
  expect(() => { background.setOpenAtLogin(true) }).toThrow('cannot open at login')
  expect(app.setLoginItemSettings).not.toHaveBeenCalled()
})

it('keeps the earlier choice when the new one was not stored', async () => {
  const { seen, create } = setup({ saveKeepsRunning: () => Promise.reject(new Error('disk full')) })
  const background = create()
  await expect(background.setKeepsRunning(false)).rejects.toThrow('disk full')
  expect(background.state.keepsRunning).toBe(true)
  expect(seen).toEqual([])
})

it.each([
  { isListed: true, wasOpenedAtLogin: true, keepsRunning: true, isHidden: true },
  { isListed: true, wasOpenedAtLogin: true, keepsRunning: false, isHidden: false },
  { isListed: true, wasOpenedAtLogin: false, keepsRunning: true, isHidden: false },
  // The system opens it again after a restart although it is not on the list.
  { isListed: false, wasOpenedAtLogin: true, keepsRunning: true, isHidden: false },
])('starts without a window only from the login list with the icon there: %o', ({ isListed, wasOpenedAtLogin, keepsRunning, isHidden }) => {
  const { item, create } = setup({ keepsRunning })
  Object.assign(item, { openAtLogin: isListed, wasOpenedAtLogin })
  expect(create().startsWithoutWindow()).toBe(isHidden)
})

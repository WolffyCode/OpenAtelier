// @vitest-environment jsdom
/** Notices outside the window, with stand-ins for the browser's notifications and the desktop application's. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NoticeKey } from '../src/contract.ts'
import { BrowserNotifier } from '../src/client/browser-notifier.ts'
import { DesktopNotifier } from '../src/client/desktop-notifier.ts'

const notice = (id: string) => ({ key: `chat/${id}` as NoticeKey, title: 'Login fix', body: 'waiting for approval' })
/** Long enough for another window to have said it is in front. */
const settled = () => new Promise((resolve) => { setTimeout(resolve, 260) })

class FakeNotification {
  static permission: NotificationPermission = 'granted'
  static readonly requestPermission = vi.fn(async () => { FakeNotification.permission = 'granted' })
  static readonly shown: FakeNotification[] = []
  onclick: (() => void) | null = null
  readonly close = vi.fn()
  constructor(readonly title: string, readonly options: NotificationOptions) { FakeNotification.shown.push(this) }
}

const permissionStatus = new EventTarget()
let hasFocus = false
const releases: (() => void)[] = []

beforeEach(() => {
  FakeNotification.permission = 'granted'
  FakeNotification.shown.length = 0
  hasFocus = false
  vi.stubGlobal('Notification', FakeNotification)
  vi.stubGlobal('isSecureContext', true)
  vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus)
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: async () => permissionStatus } })
})
afterEach(() => {
  for (const release of releases.splice(0)) release()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function browser() {
  const notifier = new BrowserNotifier()
  releases.push(notifier.follow())
  return notifier
}

it('says why the browser shows nothing, asks when it is told to, and follows the permission', async () => {
  vi.stubGlobal('isSecureContext', false)
  expect(browser().access.getSnapshot()).toBe('insecure')
  vi.stubGlobal('isSecureContext', true)
  FakeNotification.permission = 'default'
  const notifier = browser()
  expect(notifier.access.getSnapshot()).toBe('undecided')
  notifier.show(notice('a'))
  notifier.ask()
  await vi.waitFor(() => { expect(notifier.access.getSnapshot()).toBe('ready') })
  notifier.ask()
  expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1)
  FakeNotification.permission = 'denied'
  permissionStatus.dispatchEvent(new Event('change'))
  expect(notifier.access.getSnapshot()).toBe('refused')
  await settled()
  expect(FakeNotification.shown).toEqual([])
})

it('shows one under its own tag while no window is in front, and opens the notice when it is pressed', async () => {
  const notifier = browser()
  const opened = vi.fn()
  notifier.onOpened(opened)
  const focus = vi.spyOn(window, 'focus').mockImplementation(() => {})
  notifier.show(notice('a'))
  notifier.show(notice('b'))
  notifier.close(notice('b').key)
  await settled()
  expect(FakeNotification.shown.map(({ title, options }) => [title, options])).toEqual([
    ['Login fix', { body: 'waiting for approval', tag: 'chat/a' }],
  ])
  FakeNotification.shown[0]?.onclick?.()
  expect(focus).toHaveBeenCalledOnce()
  expect(FakeNotification.shown[0]?.close).toHaveBeenCalledOnce()
  expect(opened.mock.calls).toEqual([['chat/a']])
})

it('shows nothing while this window or another one is in front', async () => {
  const [front, back] = [browser(), browser()]
  hasFocus = true
  front.show(notice('a'))
  hasFocus = false
  back.show(notice('b'))
  // The other window answers that it is the one in front.
  hasFocus = true
  await settled()
  expect(FakeNotification.shown).toEqual([])
})

it('hands notices to the desktop application, and hears from it which one was pressed and whether they are allowed', async () => {
  let tellRefused = (_isRefused: boolean): void => {}
  let tellOpened = (_id: string): void => {}
  const bridge = {
    show: vi.fn(), close: vi.fn(), ask: vi.fn(), openSettings: vi.fn(), isRefused: vi.fn(async () => true),
    onRefused: (listener: (isRefused: boolean) => void) => { tellRefused = listener; return () => {} },
    onOpened: (listener: (id: string) => void) => { tellOpened = listener; return () => {} },
  }
  const notifier = new DesktopNotifier(bridge, true)
  releases.push(notifier.follow())
  await vi.waitFor(() => { expect(notifier.access.getSnapshot()).toBe('refused') })
  tellRefused(false)
  expect([notifier.place, notifier.access.getSnapshot()]).toEqual(['mac', 'ready'])
  const opened = vi.fn()
  notifier.onOpened(opened)
  notifier.show(notice('a'))
  notifier.close(notice('a').key)
  notifier.ask()
  notifier.openSettings()
  tellOpened('chat/a')
  expect(bridge.show.mock.calls).toEqual([[{ id: 'chat/a', title: 'Login fix', body: 'waiting for approval' }]])
  expect(bridge.close.mock.calls).toEqual([['chat/a']])
  expect([bridge.ask.mock.calls.length, bridge.openSettings.mock.calls.length]).toEqual([1, 1])
  expect(opened.mock.calls).toEqual([['chat/a']])
})

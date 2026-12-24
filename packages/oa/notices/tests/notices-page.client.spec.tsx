// @vitest-environment jsdom
/** The notifications page of the settings: what it lists, what a press asks for and what it says when it cannot. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import type { RegisteredKind } from '../src/client/model.ts'
import type { OutsideAccess, OutsideNotifier } from '../src/client/outside.ts'
import type { PreferencesView } from '../src/client/preferences.ts'
import { NoticesPage } from '../src/client/ui/NoticesPage.tsx'
import { zh } from '../src/client/ui/page-locales.ts'
import { hookOf } from './support/hooks.client.ts'
import { APPROVAL, REPLIED, SYNCED } from './support/notice-fixtures.client.ts'

const t = (key: keyof typeof zh, values: Record<string, unknown> = {}) =>
  zh[key].replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(values[name]))

afterEach(cleanup)

const chat = (kind: RegisteredKind['kind']): RegisteredKind => ({ pluginId: '@openatelier/component-chat', pluginName: undefined, isFromApp: false, kind })
const LINK: RegisteredKind = {
  pluginId: '@openatelier/hosts', pluginName: undefined, isFromApp: true,
  kind: { ...APPROVAL, kind: 'app.host.link', listed: () => ({ name: '后台断开' }) },
}
const MERGE: RegisteredKind = {
  pluginId: 'git-panel', pluginName: () => 'Git 面板', isFromApp: false, kind: { ...REPLIED, kind: 'git.merge', defaultEvent: () => '有新的合并请求' },
}

function page(options: {
  readonly plugins?: readonly RegisteredKind[]
  readonly place?: OutsideNotifier['place']
  readonly access?: OutsideAccess
  readonly openSystemSettings?: () => void
} = {}) {
  const kinds = createSnapshotStore([LINK, chat(REPLIED), chat(SYNCED), chat(APPROVAL), ...options.plugins ?? []])
  const preferences = createSnapshotStore<PreferencesView>({ muted: [], system: 'action' })
  const doNotDisturb = createSnapshotStore(false)
  const access = createSnapshotStore<OutsideAccess>(options.access ?? 'ready')
  const link = createSnapshotStore<HostLinkStatus>({ state: 'connected', since: 0 })
  const calls = {
    change: vi.fn(), retry: vi.fn(), forgetFailure: vi.fn(), ask: vi.fn(),
    setDoNotDisturb: vi.fn((isOn: boolean) => { doNotDisturb.set(isOn) }),
  }
  const { unmount } = render(<NoticesPage
    t={t as never}
    place={options.place ?? 'mac'}
    openSystemSettings={options.openSystemSettings}
    {...calls}
    useKinds={hookOf(kinds)}
    usePreferences={hookOf(preferences)}
    useDoNotDisturb={hookOf(doNotDisturb)}
    useAccess={hookOf(access)}
    useLink={hookOf(link)}
  />)
  return { preferences, doNotDisturb, link, calls, unmount }
}

const rows = () => screen.getAllByRole('listitem').map(row => row.textContent)
const rowOf = (name: string) => within(screen.getByText(name).closest('li') as HTMLElement)

it('lists the kinds needing the user as always on, the news with a switch, and none that is only recorded', () => {
  const { calls, preferences } = page()
  expect(rows()).toEqual([
    '等你批准一直提醒', '后台断开一直提醒', '回了话', '勿扰只有等你处理的才弹出来，别的只记着', 'Mac 通知软件不在前面时等我处理的',
  ])
  fireEvent.click(screen.getByRole('switch', { name: '回了话' }))
  expect(calls.change).toHaveBeenLastCalledWith({ field: 'muted', kind: 'chat.replied', isMuted: true })
  act(() => { preferences.set({ muted: ['chat.replied'], system: 'action' }) })
  expect(screen.getByRole('switch', { name: '回了话' }).getAttribute('aria-checked')).toBe('false')
  fireEvent.click(rowOf('回了话').getByRole('button', { name: '恢复默认：开' }))
  expect(calls.change).toHaveBeenLastCalledWith({ field: 'muted', kind: 'chat.replied', isMuted: false })
})

it('lists the kinds of the user\'s plugins on a card of their own, with the plugin\'s name', () => {
  page({ plugins: [MERGE, { ...MERGE, pluginName: undefined, kind: { ...APPROVAL, kind: 'git.conflict', defaultEvent: () => '合并冲突' } }] })
  const card = document.querySelector<HTMLElement>('[data-oa-notices-plugins]')
  expect([...card?.querySelectorAll('li') ?? []].map(row => row.textContent)).toEqual([
    '合并冲突用户插件 · git-panel一直提醒', '有新的合并请求用户插件 · Git 面板',
  ])
  expect(screen.getByRole('switch', { name: '有新的合并请求' })).toBeTruthy()
})

it('switches do not disturb and gives its default back', () => {
  const { calls } = page()
  fireEvent.click(screen.getByRole('switch', { name: '勿扰' }))
  expect(calls.setDoNotDisturb).toHaveBeenLastCalledWith(true)
  fireEvent.click(rowOf('勿扰').getByRole('button', { name: '恢复默认：关' }))
  expect(calls.setDoNotDisturb).toHaveBeenLastCalledWith(false)
})

it('picks what goes to the system, having it ask the user first', async () => {
  const { calls, preferences } = page()
  fireEvent.click(screen.getByRole('button', { name: 'Mac 通知: 等我处理的' }))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: '不用' }))
  expect(calls.change).toHaveBeenLastCalledWith({ field: 'system', mode: 'off' })
  expect(calls.ask).not.toHaveBeenCalled()
  act(() => { preferences.set({ muted: [], system: 'off' }) })
  fireEvent.click(rowOf('Mac 通知').getByRole('button', { name: '恢复默认：等我处理的' }))
  expect(calls.change).toHaveBeenLastCalledWith({ field: 'system', mode: 'action' })
  expect(calls.ask).toHaveBeenCalledOnce()
})

it('says why the system shows nothing, and offers what can be done about it', () => {
  const openSystemSettings = vi.fn()
  page({ access: 'refused', openSystemSettings })
  expect(screen.getByText('Mac 没让 OpenAtelier 发通知')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '去打开' }))
  expect(openSystemSettings).toHaveBeenCalledOnce()
  const said = (access: OutsideAccess) => {
    cleanup()
    const { calls } = page({ place: 'browser', access })
    return { row: rows().at(-1), calls }
  }
  expect(said('refused').row).toBe('浏览器通知浏览器没让这个网页发通知，点地址栏左边的图标打开没有权限')
  expect(said('insecure').row).toBe('浏览器通知这个地址用不了，要用 https 或 localhost 打开用不了')
  expect(said('unsupported').row).toBe('浏览器通知这个浏览器发不了通知用不了')
  const undecided = said('undecided')
  fireEvent.click(screen.getByRole('button', { name: '允许通知' }))
  expect(undecided.calls.ask).toHaveBeenCalledOnce()
  expect(said('ready').row).toBe('浏览器通知网页不在前面时等我处理的')
})

it('says under its card that a change was not saved, and forgets it once left', () => {
  const { calls, preferences, unmount } = page({ plugins: [MERGE] })
  const cardBefore = () => screen.getByRole('alert').previousElementSibling?.textContent
  act(() => { preferences.set({ muted: [], system: 'action', failed: { field: 'muted', kind: 'git.merge', isMuted: true } }) })
  expect(cardBefore()).toContain('Git 面板')
  act(() => { preferences.set({ muted: [], system: 'action', failed: { field: 'muted', kind: 'chat.replied', isMuted: true } }) })
  expect(cardBefore()).toContain('回了话')
  act(() => { preferences.set({ muted: [], system: 'action', failed: { field: 'system', mode: 'all' } }) })
  expect(cardBefore()).toContain('Mac 通知')
  fireEvent.click(screen.getByRole('button', { name: '再试一次' }))
  expect(calls.retry).toHaveBeenCalledOnce()
  unmount()
  expect(calls.forgetFailure).toHaveBeenCalledOnce()
})

it('takes no change while the backend is away', () => {
  const { link } = page()
  act(() => { link.set({ state: 'reconnecting', since: 0 }) })
  expect(screen.getByRole('alert').textContent).toContain('后台没连上，先不能改')
  expect(document.querySelector('[data-oa-notices-locked]')?.hasAttribute('inert')).toBe(true)
})

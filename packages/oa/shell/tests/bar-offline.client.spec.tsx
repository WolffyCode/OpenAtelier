// @vitest-environment jsdom
/** S16 一: the bar buttons that need the backend are grey while the window is not connected to it. */
import { act } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { SlotTestRuntime, contextMenuHook, themeSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { apply, inject } from '../src/client/index.ts'
import { hostReachOf, offlineReasonOf } from '../src/client/bar-offline.ts'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT, BAR_CANVAS_SLOT } from '../src/contract.ts'

const t = (key: string) => key

describe('how the window reaches the backend', () => {
  it('reads a link that never got through as starting, given up on or not, and one that had been through as down', () => {
    expect(hostReachOf({ state: 'connected', since: 0 })).toBe('connected')
    expect(hostReachOf({ state: 'starting', since: 0 })).toBe('starting')
    expect(hostReachOf({ state: 'failed', since: 0, atStart: true })).toBe('starting')
    expect(hostReachOf({ state: 'reconnecting', since: 0 })).toBe('down')
    expect(hostReachOf({ state: 'failed', since: 0, atStart: false })).toBe('down')
  })

  it('greys every fixed button but settings at the start, only 新会话 once cut off, and never a plugin\'s own', () => {
    const fixed = Object.values(BAR_BUTTON_IDS)
    const greyAtStart = fixed.filter(id => offlineReasonOf(id, 'starting', t) !== undefined)
    expect(greyAtStart).toEqual(fixed.filter(id => id !== BAR_BUTTON_IDS.settings))
    expect(fixed.filter(id => offlineReasonOf(id, 'down', t) !== undefined)).toEqual([BAR_BUTTON_IDS.newSession])
    expect(offlineReasonOf(BAR_BUTTON_IDS.newSession, 'down', t)).toBe('bar.offlineNewSession')
    expect(offlineReasonOf(BAR_BUTTON_IDS.search, 'starting', t)).toBe('bar.offlineStarting')
    expect(offlineReasonOf('plugin.timer', 'starting', t)).toBeUndefined()
    expect(fixed.filter(id => offlineReasonOf(id, 'connected', t) !== undefined)).toEqual([])
  })
})

/** The shell, mounted with a link to the backend the test sets. */
async function mountShell(link: HostLinkStatus) {
  window.localStorage.clear()
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  runtime.releasePanelInfoSource()
  const { ctx } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  ctx.provide('theme', { getTheme: () => themeSnapshot(), overrideTokens: vi.fn(() => () => {}) } as never)
  const status = createSnapshotStore<HostLinkStatus>(link)
  ctx.provide('hostStatus', { local: { status, reconnect: () => {} }, of: () => undefined } as never)
  runtime.slots.provideRoot({ props: { useContextMenu: contextMenuHook(() => {}) } })
  await runtime.mount({ inject, apply })
  const button = (name: string) => () => <button onClick={() => { pressed.push(name) }}>{name}</button>
  const pressed: string[] = []
  for (const id of [BAR_BUTTON_IDS.sessions, BAR_BUTTON_IDS.newSession, BAR_BUTTON_IDS.search, BAR_BUTTON_IDS.settings]) {
    runtime.slots.register({ name: BAR_BUTTON_SLOT, id }, button(id))
  }
  const view = runtime.renderRoot()
  const grey = () => [...view.container.querySelectorAll('[data-oa-offline] button')].map(part => part.textContent)
  return { runtime, view, status, grey, pressed }
}

describe('the bars without the backend', () => {
  it('draw the canvas button\'s placeholder and grey the buttons at the start, and give them back once connected', async () => {
    const { runtime, view, status, grey, pressed } = await mountShell({ state: 'starting', since: 0 })
    expect(grey()).toEqual([BAR_BUTTON_IDS.sessions, BAR_BUTTON_IDS.newSession, BAR_BUTTON_IDS.search])
    expect(view.container.querySelector('[data-oa-canvas-placeholder]')).not.toBeNull()
    const greySearch = view.container.querySelector<HTMLElement>('[data-oa-offline] [inert] button')
    expect(greySearch?.closest('[inert]')).not.toBeNull()
    expect(greySearch?.closest('[data-oa-offline]')?.getAttribute('aria-disabled')).toBe('true')
    view.container.querySelector<HTMLButtonElement>('button:not([data-oa-offline] button)')?.click()
    expect(pressed).toEqual([BAR_BUTTON_IDS.settings])
    act(() => { status.set({ state: 'connected', since: 1 }) })
    expect(grey()).toEqual([])
    // Connected, but the canvas plugin draws nothing yet: no placeholder stands in for a button that is not coming.
    expect(view.container.querySelector('[data-oa-canvas-placeholder]')).toBeNull()
    await act(async () => { runtime.slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>) })
    expect(view.container.textContent).toContain('Canvas')
  })

  it('grey only 新会话 once cut off while in use, the canvas button staying', async () => {
    const { runtime, view, status, grey } = await mountShell({ state: 'connected', since: 0 })
    await act(async () => { runtime.slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>) })
    act(() => { status.set({ state: 'reconnecting', since: 1 }) })
    expect(grey()).toEqual([BAR_BUTTON_IDS.newSession])
    expect(view.container.querySelector('[data-oa-canvas-placeholder]')).toBeNull()
    act(() => { status.set({ state: 'failed', since: 2, atStart: false }) })
    expect(grey()).toEqual([BAR_BUTTON_IDS.newSession])
  })
})

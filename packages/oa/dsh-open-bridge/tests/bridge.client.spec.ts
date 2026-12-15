// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSidebarRightController } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/service.ts'
import { SidebarRightTabRegistry } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-registry.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { CHAT_KIND } from '@openatelier/component-chat/client/contract'
import { expect, it, onTestFinished, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'

it('captures the initiating chat before notification and hands navigation back on disposal', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const tabs = new SidebarRightTabRegistry(ctx)
  tabs.register({ id: 'test-browser', kind: 'browser', priority: 'builtin', title: () => 'Browser' })
  const { controller } = createSidebarRightController(tabs, vi.fn(), {
    autoFullscreen: () => false,
    openWithFocus: (_id, run) => { run() },
    closeWithFocus: (_id, _pane, run) => { run() },
  })
  onTestFinished(() => { controller.tabDomain.dispose() })
  const available = controller.canOpen('browser')
  expect(available.getSnapshot()).toBe(true)
  const parent = brandString<SessionId>('parent')
  let canvasId = 'first'
  const chat = (id: string, session: string) => ({ id, kind: CHAT_KIND, state: { target: { type: 'session', session } } })
  const entries = [
    { ...chat('other', parent), kind: 'test' },
    { ...chat('invalid', parent), state: null },
    chat('child-chat', 'child'),
    chat('source-chat', parent),
  ]
  const notify = vi.fn(() => {
    canvasId = 'second'
    entries.length = 0
  })
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  onTestFinished(() => { debug.mockRestore() })
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('sidebarRight', controller)
  ctx.provide('contextMenus', { notify } as never)
  ctx.provide('canvas', {
    currentCanvas: { getSnapshot: () => canvasId },
    components: { getSnapshot: () => entries },
  } as never)
  const owner = ctx.plugin({ apply, inject })
  await owner.await()
  expect(available.getSnapshot()).toBe(false)
  controller.openResource('dsh-resource://subagentchat/session/child', { origin: parent })
  controller.openTab('browser', { trigger: 'auto' })
  expect(debug.mock.calls).toEqual([
    ['Canvas open', { canvasId: 'first', componentId: 'source-chat', entry: 'resource', trigger: 'user' }],
    ['Canvas open', { canvasId: 'second', componentId: undefined, entry: 'tab', trigger: 'auto' }],
  ])
  expect(notify).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/这类内容|cannot display/u), false)
  expect(controller.tabsIn(parent)).toEqual([])
  await owner.dispose()
  expect(available.getSnapshot()).toBe(true)
  expect(() => { controller.openTab('browser') }).toThrow('no session surface')
})

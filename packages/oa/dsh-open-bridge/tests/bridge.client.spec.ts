// @vitest-environment jsdom
import { CHAT_KIND, CHAT_SCENES } from '@openatelier/component-chat/contract'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSidebarRightController } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/service.ts'
import { SidebarRightTabRegistry } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-registry.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'

/** The terminal's own answer is tested where it is given; here it only has to be asked. */
const canPrefill = (command: string): boolean => !/[\p{Cc}\p{Cf}]/u.test(command)

it('captures the initiating chat, routes an address through the canvas, and hands navigation back on disposal', async () => {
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
  ctx.provide('agentSessions', { sessions: { getSnapshot: () => new Map() }, planReviews: { getSnapshot: () => new Map(), subscribe: () => () => {} } } as never)
  ctx.provide('remote.workspaceFiles', {} as never)
  ctx.provide('remote', { workspaceFiles: {} } as never)
  const parent = brandString<SessionId>('parent')
  let canvasId = 'first'
  const chat = (id: string, session: string) => ({ id, kind: CHAT_KIND, state: { target: { type: 'session', session } } })
  const entries = [
    { ...chat('other', parent), kind: 'test' },
    { ...chat('invalid', parent), state: null },
    chat('child-chat', 'child'),
    chat('source-chat', parent),
  ]
  const notify = vi.fn()
  // The canvas changes as soon as the open is handed over, so the bridge must have read its source before.
  const open = vi.fn(() => {
    canvasId = 'second'
    entries.length = 0
    return Promise.resolve({ status: 'rejected', reason: 'no-acceptor' })
  })
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  onTestFinished(() => { debug.mockRestore() })
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('sidebarRight', controller)
  ctx.provide('contextMenus', { notify } as never)
  ctx.provide('canvas', {
    currentCanvas: { getSnapshot: () => canvasId },
    components: { getSnapshot: () => entries },
    open,
    canOpen: () => ({ getSnapshot: () => false, subscribe: () => () => {} }),
  } as never)
  const owner = ctx.plugin({ apply, inject })
  await owner.await()
  expect(available.getSnapshot()).toBe(false)
  controller.openResource('dsh-resource://subagentchat/session/child', { origin: parent })
  await Promise.resolve()
  controller.openTab('browser', { trigger: 'auto' })
  expect(debug.mock.calls).toEqual([
    ['Canvas open', { canvasId: 'first', componentId: 'source-chat', entry: 'resource', trigger: 'user' }],
    ['Canvas open', { canvasId: 'second', componentId: undefined, entry: 'tab', trigger: 'auto' }],
  ])
  expect(open.mock.calls).toEqual([[
    { scene: CHAT_SCENES.subagent, target: { address: 'dsh-resource://subagentchat/session/child' } },
    { from: 'source-chat', userInitiated: true },
  ]])
  // The address is the canvas's to report; only the tab, which the canvas cannot take yet, is reported here.
  expect(notify).toHaveBeenCalledTimes(1)
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/这类内容|cannot display/u), false)
  expect(controller.tabsIn(parent)).toEqual([])
  await owner.dispose()
  expect(available.getSnapshot()).toBe(true)
  expect(() => { controller.openTab('browser') }).toThrow('no session surface')
})

it('opens a link asked for beside in a new card, and hands a pointed link to the canvas as its tab and scene', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const { controller } = createSidebarRightController(new SidebarRightTabRegistry(ctx), vi.fn(), {
    autoFullscreen: () => false,
    openWithFocus: (_id, run) => { run() },
    closeWithFocus: (_id, _pane, run) => { run() },
  })
  onTestFinished(() => { controller.tabDomain.dispose() })
  const source = brandString<SessionId>('source')
  const open = vi.fn(() => Promise.resolve({ status: 'rejected', reason: 'no-acceptor' }))
  const stat = vi.fn(async () => ({ ok: true, value: { absolutePath: '/proj/src/a.ts' } }))
  const list = vi.fn(async function* () { yield { entries: [], isLast: true } })
  ctx.provide('agentSessions', { sessions: { getSnapshot: () => new Map([[source, { cwd: '/proj' }]]) } } as never)
  ctx.provide('remote.workspaceFiles', { stat, list } as never)
  ctx.provide('remote', { workspaceFiles: { stat, list } } as never)
  const pointLink = vi.fn()
  const goTo = vi.fn()
  ctx.provide('editor', { goTo } as never)
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  onTestFinished(() => { debug.mockRestore() })
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('sidebarRight', controller)
  const terminal = vi.fn(async () => ({ status: 'opened' }))
  type CommandMenu = import('@deepseek-ai/dsh-client-ui-context-menu/client').MenuContribution<'shell-command'>
  const register = vi.fn<(menu: CommandMenu) => () => void>(() => () => {})
  ctx.provide('terminal', { open: terminal, canPrefill } as never)
  ctx.provide('contextMenus', { notify: vi.fn(), register } as never)
  ctx.provide('canvas', {
    currentCanvas: { getSnapshot: () => 'first' },
    components: { getSnapshot: () => [{ id: 'source-chat', kind: CHAT_KIND, state: { target: { type: 'session', session: source } } }] },
    open,
    canOpen: () => ({ getSnapshot: () => true, subscribe: () => () => {} }),
    pointLink,
  } as never)
  const owner = ctx.plugin({ apply, inject })
  await owner.await()
  const menu = register.mock.calls[0]![0]
  const actions = await menu.resolve({ sessionId: source, cwd: '/proj', command: 'pwd' }, new AbortController().signal)
  await actions[0]?.run?.()
  await actions[1]?.run?.()
  expect(terminal.mock.calls).toEqual([[{ from: 'source-chat', cwd: '/proj' }], [{ from: 'source-chat', cwd: '/proj', prefill: 'pwd' }]])
  expect(controller.canOpen('browser').getSnapshot()).toBe(true)
  const url = 'http://localhost:5173/app'
  controller.openTab('browser', { origin: source, params: { url } })
  await Promise.resolve()
  expect(open).toHaveBeenLastCalledWith({ scene: CHAT_SCENES.web, target: { address: url } }, { from: 'source-chat', userInitiated: true })
  const file = 'dsh-resource://file/session/source//proj/src/a.ts'
  controller.openResource(file, { origin: source, preferNewPane: true })
  await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(2) })
  expect(open).toHaveBeenLastCalledWith(
    { scene: CHAT_SCENES.code, target: { address: 'dsh-resource://file/absolute/proj/src/a.ts' } },
    { from: 'source-chat', userInitiated: true, alwaysNew: true },
  )
  for (const [status, line] of [['opened', 8], ['revealed', 19]] as const) {
    open.mockResolvedValueOnce({ status, componentId: 'file-tab', cardId: 'files' } as never)
    controller.openResource(file, { origin: source, params: { line } })
    await vi.waitFor(() => { expect(goTo).toHaveBeenLastCalledWith('file-tab', line) })
  }
  const directory = { ok: false, error: { code: 'workspace-file/not-regular-file', details: { kind: 'directory' } } }
  stat.mockResolvedValueOnce(directory as never)
  controller.openResource('dsh-resource://file/session/source//proj/src', { origin: source })
  await vi.waitFor(() => { expect(open).toHaveBeenLastCalledWith(
    { scene: 'openatelier.chat/folder', target: { directory: '/proj/src' } },
    { from: 'source-chat', userInitiated: true },
  ) })
  expect(list).toHaveBeenCalledWith('directory:/proj', '/proj/src', expect.anything(), expect.anything())
  stat.mockResolvedValueOnce(directory as never)
  list.mockImplementationOnce(async function* () { throw new Error('outside workspace') })
  controller.openResource('dsh-resource://file/session/source//elsewhere', { origin: source })
  await vi.waitFor(() => { expect(list).toHaveBeenCalledTimes(2) })
  expect(open).toHaveBeenCalledTimes(5)
  const plan = 'dsh-resource://plan/source/call1'
  controller.openResource(plan, { origin: source })
  await vi.waitFor(() => {
    expect(open).toHaveBeenLastCalledWith({ scene: CHAT_SCENES.document, target: { address: plan } }, { from: 'source-chat', userInitiated: true })
  })
  controller.pointResource(file, { origin: source })
  controller.pointResource('dsh-resource://elsewhere/x', { origin: source })
  controller.pointResource(file)
  controller.pointResource(undefined, { origin: source })
  expect(pointLink.mock.calls).toEqual([
    [{ from: 'source-chat', scene: CHAT_SCENES.code }],
    [undefined],
    [undefined],
    [undefined],
  ])
  await owner.dispose()
})

type CommandMenu = import('@deepseek-ai/dsh-client-ui-context-menu/client').MenuContribution<'shell-command'>

/** The bridge in a window with one conversation in `/proj`; the services a test names are added to it, or left out. */
async function bench(services: Record<string, unknown> = {}) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const { controller } = createSidebarRightController(new SidebarRightTabRegistry(ctx), vi.fn(), {
    autoFullscreen: () => false,
    openWithFocus: (_id, run) => { run() },
    closeWithFocus: (_id, _pane, run) => { run() },
  })
  onTestFinished(() => { controller.tabDomain.dispose() })
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  onTestFinished(() => { debug.mockRestore() })
  const session = brandString<SessionId>('source')
  const open = vi.fn<(request: unknown, options: unknown) => Promise<unknown>>(async () => ({ status: 'opened', componentId: 'tab', cardId: 'card' }))
  const notify = vi.fn()
  const register = vi.fn<(menu: CommandMenu) => () => void>(() => () => {})
  const workspaceFiles = { stat: async () => ({ ok: true, value: { absolutePath: '/proj/src/a.ts' } }), list: vi.fn() }
  const provided = {
    agentSessions: {
      sessions: { getSnapshot: () => new Map([[session, { cwd: '/proj' }]]) },
      planReviews: { getSnapshot: () => new Map(), subscribe: () => () => {} },
    },
    'remote.workspaceFiles': workspaceFiles, remote: { workspaceFiles }, locale: new LocaleRuntime(ctx), sidebarRight: controller,
    contextMenus: { notify, register },
    canvas: {
      currentCanvas: { getSnapshot: () => 'first' }, open, pointLink: vi.fn(),
      components: { getSnapshot: () => [{ id: 'source-chat', kind: CHAT_KIND, state: { target: { type: 'session', session } } }] },
      canOpen: () => ({ getSnapshot: () => true, subscribe: () => () => {} }),
    },
    ...services,
  }
  for (const [name, service] of Object.entries(provided)) ctx.provide(name as 'canvas', service as never)
  await ctx.plugin({ apply, inject }).await()
  const actionsFor = async (command: string) => {
    const menu = register.mock.calls[0]?.[0]
    if (menu === undefined) throw new Error('No command menu was registered')
    return menu.resolve({ sessionId: session, cwd: '/proj', command }, new AbortController().signal)
  }
  return { ctx, controller, session, open, notify, actionsFor }
}

const FILE = 'dsh-resource://file/session/source//proj/src/a.ts'

it('routes every link without the file component, which only the jump to a line needs', async () => {
  const { controller, session, open } = await bench()
  controller.openResource('https://example.com/', { origin: session })
  controller.openResource(FILE, { origin: session, params: { line: 3 } })
  await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(2) })
  const scenes = open.mock.calls.map(([request]) => (request as { scene: string }).scene)
  expect(scenes.toSorted()).toEqual([CHAT_SCENES.code, CHAT_SCENES.web].toSorted())
})

it('goes to the line in the card the user picks, and nowhere when none is picked', async () => {
  const goTo = vi.fn()
  const { controller, session, open } = await bench({ editor: { goTo } })
  const pick = Promise.withResolvers<{ cardId: string; componentId: string } | undefined>()
  open.mockResolvedValueOnce({ status: 'choosing', candidates: [], picked: pick.promise })
  controller.openResource(FILE, { origin: session, params: { line: 42 } })
  await vi.waitFor(() => { expect(open).toHaveBeenCalledOnce() })
  expect(goTo).not.toHaveBeenCalled()
  pick.resolve({ cardId: 'second', componentId: 'second-tab' })
  await vi.waitFor(() => { expect(goTo).toHaveBeenCalledWith('second-tab', 42) })
  open.mockResolvedValueOnce({ status: 'choosing', candidates: [], picked: Promise.resolve(undefined) })
  controller.openResource(FILE, { origin: session, params: { line: 7 } })
  await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(2) })
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  expect(goTo).toHaveBeenCalledOnce()
})

it('says why a command cannot run again, and why a terminal did not open', async () => {
  const terminal = vi.fn(async () => ({ status: 'rejected', reason: 'no-card', message: 'No card for it' }))
  const { actionsFor, notify } = await bench({ terminal: { open: terminal, canPrefill } })
  const [, single] = await actionsFor('pwd\n')
  expect(single?.disabled).toBeUndefined()
  await single?.run?.()
  expect(terminal).toHaveBeenCalledWith({ from: 'source-chat', cwd: '/proj', prefill: 'pwd' })
  expect(notify.mock.calls).toEqual([['No card for it', false]])
  const [, several] = await actionsFor('cd a\nls')
  expect(several).toMatchObject({ disabled: true, disabledReason: expect.stringMatching(/多行|Several lines/u) as string })
  for (const command of ['rm a\u200b', 'ls \u202etxt', 'ls\u001b[A']) {
    const [, hidden] = await actionsFor(command)
    expect(hidden).toMatchObject({ disabled: true, disabledReason: expect.stringMatching(/看不见|Invisible/u) as string })
  }
})

it('shows a scheduled task beside the conversation whose card named it', async () => {
  const registerType = vi.fn<(type: { kind: string; accepts?: Record<string, (target: unknown) => unknown> }) => () => void>(() => () => {})
  const { ctx, controller, session, open } = await bench()
  controller.openTab('scheduleTask', { params: { sessionId: session, id: brandString<ScheduleId>('schedule-1') } })
  const target = { address: 'dsh-resource://schedule/schedule-1' }
  expect(open).toHaveBeenCalledWith({ scene: CHAT_SCENES.document, target }, { from: 'source-chat', userInitiated: true })
  ctx.canvas.registerType = registerType as never
  ctx.provide('slots', { inject: () => () => {}, register: () => () => {} } as never)
  await vi.waitFor(() => { expect(registerType).toHaveBeenCalledTimes(2) })
  const accepting = registerType.mock.calls.filter(([type]) => type.accepts?.[CHAT_SCENES.document]?.(target) !== undefined)
  expect(accepting.map(([type]) => type.kind)).toEqual(['openatelier.scheduled-task'])
})

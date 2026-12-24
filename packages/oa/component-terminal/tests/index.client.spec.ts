/**
 * The plugin as the application loads it: the kind it offers the canvas, the body it registers for that kind, the
 * `ctx.terminal` other plugins call, and what it leaves behind when it is unloaded.
 */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { defaultAppearance } from '@deepseek-ai/dsh-client-test-runtime'
import type { WebTerminalId } from '@deepseek-ai/dsh-api-terminal-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CanvasComponentType, CanvasId, CardId, ComponentId, ComponentRef } from '@openatelier/canvas/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import { describe, expect, it, vi } from 'vitest'
import { TERMINAL_KIND, TERMINAL_SERVICE, type OpenTerminalOptions, type TerminalState } from '../src/client/contract.ts'
import { OA_TERMINAL_CANNOT_OPEN } from '../src/client/error-codes.ts'
import { apply, inject } from '../src/client/index.ts'
import { dictionaries, type TerminalLocaleKey } from '../src/client/locales.ts'
import { terminalStateSchema } from '../src/client/state.ts'
import { TerminalTab } from '../src/client/view/TerminalTab.tsx'
import { FakeCanvas, FakeTerminalModels, runningState } from './support/fakes.client.ts'

const implementation = '@openatelier/component-terminal#terminal'
const localHost = brandString<HostId>('this-computer')
const otherHost = brandString<HostId>('that-computer')
const canvasId = brandString<CanvasId>('canvas-a')
const homePlace = brandString<SessionId>('directory:~')
const cardId = brandString<CardId>('card-being-made')
const componentId = brandString<ComponentId>('tab-being-made')

/** The locale as the plugin uses it, over the package's own dictionaries; the test sets the language. */
function fakeLocale() {
  const snapshot = createSnapshotStore<{ active: keyof typeof dictionaries; revision: number }>({ active: 'zh', revision: 0 })
  const translate = (key: TerminalLocaleKey, params: Record<string, string> = {}): string => {
    return dictionaries[snapshot.getSnapshot().active][key].replace(/\{(\w+)\}/gu, (_match, name: string) => params[name] ?? '')
  }
  return {
    register: vi.fn(() => () => {}),
    bind: vi.fn(() => translate),
    subscribe: (listener: () => void): (() => void) => snapshot.subscribe(listener),
    getSnapshot: (): { active: keyof typeof dictionaries; revision: number } => snapshot.getSnapshot(),
    /** Set the window's language. */
    speak: (active: keyof typeof dictionaries): void => { snapshot.set({ active, revision: snapshot.getSnapshot().revision + 1 }) },
  }
}

/** One body as the plugin registers it: what the slot needs to know, and the component it draws. */
interface RegisteredBody {
  readonly definition: unknown
  readonly component: unknown
}

/** The plugin started over the canvas and the Host's model, as the application starts it. */
function start() {
  const ctx = new Context()
  const models = new FakeTerminalModels()
  const canvas = new FakeCanvas()
  const trash = createSnapshotStore<readonly { readonly id: string }[]>([])
  const locale = fakeLocale()
  const releaseKind = vi.fn()
  const releaseBody = vi.fn()
  const registeredKinds: unknown[] = []
  const registeredBodies: RegisteredBody[] = []
  ctx.provide('appearance', defaultAppearance() as never)
  ctx.provide('canvas', {
    components: canvas.components, focused: canvas.focused, currentCanvas: canvas.currentCanvas,
    addComponent: canvas.addComponent, createCard: canvas.createCard, close: canvas.close,
    registerType: (type: unknown) => {
      registeredKinds.push(type)
      return () => { releaseKind() }
    },
  } as never)
  ctx.provide('canvases', { trash } as never)
  ctx.provide('slots', {
    inject: (_slot: string, registerIt: () => () => void) => registerIt(),
    register: (definition: { readonly name: string }, component: unknown) => {
      // The settings page is drawn elsewhere.
      if (definition.name !== 'canvas.component.body') return () => {}
      registeredBodies.push({ definition, component })
      return () => { releaseBody() }
    },
  } as never)
  ctx.provide('locale', locale as never)
  ctx.provide('webTerminals', models as never)
  ctx.provide('hosts', { local: localHost } as never)
  const plugin = ctx.plugin({ inject, apply })
  return { ctx, plugin, models, canvas, locale, registeredKinds, registeredBodies, releaseKind, releaseBody }
}

/** The one kind the plugin registered. */
function kindOf(registered: readonly unknown[]): CanvasComponentType<typeof TERMINAL_KIND> {
  const [type] = registered
  if (type === undefined) throw new Error('No kind was registered')
  return type as CanvasComponentType<typeof TERMINAL_KIND>
}

/** The reference the canvas gives a kind for one of its tabs. */
function refOf(state: TerminalState): ComponentRef<typeof TERMINAL_KIND> {
  return { id: componentId, cardId, hostId: undefined, state }
}

describe('component-terminal', () => {
  it('needs the appearance settings, the canvas and its list, the slots, the dictionary, the Host\'s terminal model and the hosts', () => {
    expect(inject).toEqual(['appearance', 'canvas', 'canvases', 'slots', 'locale', 'webTerminals', 'hosts'])
  })

  it('offers the canvas one kind, the terminal, and its dictionary', async () => {
    const started = start()
    await started.plugin.await()
    const type = kindOf(started.registeredKinds)
    expect(started.registeredKinds).toHaveLength(1)
    expect(type).toMatchObject({
      kind: TERMINAL_KIND, implementation, plugin: '@openatelier/component-terminal', order: 1100,
      defaultSize: { w: 480, h: 360 }, minSize: { w: 260, h: 180 }, host: 'per-host', multiple: true, state: terminalStateSchema,
    })
    expect(type.label()).toBe('终端')
    started.locale.speak('en')
    expect(type.label()).toBe('Terminal')
    expect(started.locale.register).toHaveBeenCalledWith('oaTerminal', dictionaries)
  })

  it('registers the terminal body for that kind, handing it the terminal tabs', async () => {
    const started = start()
    await started.plugin.await()
    const [registered, ...more] = started.registeredBodies
    if (registered === undefined || more.length > 0) throw new Error('Expected one body to be registered')
    expect(registered.definition).toMatchObject({ name: 'canvas.component.body', key: implementation, locale: 'oaTerminal' })
    expect(registered.component).toBe(TerminalTab)
    const { inject: injectInto } = registered.definition as { inject: () => unknown }
    expect(Object.keys(injectInto() as object)).toEqual(['tabs', 'hooks'])
  })

  it('names a tab by the kind until its terminal has a title, each in the language now', async () => {
    const started = start()
    await started.plugin.await()
    const type = kindOf(started.registeredKinds)
    const title = type.title?.(refOf({ terminalId: 'not-known-here' as WebTerminalId, place: homePlace }))
    if (title === undefined) throw new Error('The kind names no tab')
    expect(title.getSnapshot()).toBe('终端')
    started.locale.speak('en')
    expect(title.getSnapshot()).toBe('Terminal')
  })

  it('tells the canvas what a terminal tab has not finished', async () => {
    const started = start()
    await started.plugin.await()
    const type = kindOf(started.registeredKinds)
    const opened = await started.ctx.terminal.open()
    if (opened.status !== 'opened') throw new Error('The terminal was not opened')
    const state = { terminalId: opened.id, place: homePlace }
    const unfinished = type.unfinished?.(refOf(state))
    if (unfinished === undefined) throw new Error('The kind tells of no work')
    expect(unfinished.getSnapshot()).toBeUndefined()
    const view = started.models.viewOf(opened.id)
    if (view === undefined) throw new Error('The model has no view of the terminal')
    view.state.set(runningState(opened.id))
    expect(unfinished.getSnapshot()).toEqual({ kind: 'running', detail: 'zsh' })
  })

  it('starts a terminal for a tab the canvas makes, and refuses one on another computer in the window\'s language', async () => {
    const started = start()
    await started.plugin.await()
    const type = kindOf(started.registeredKinds)
    const signal = new AbortController().signal
    const state = await type.start?.({ canvasId, cardId, host: localHost, near: undefined, signal })
    expect(state?.place).toBe('directory:~')
    await expect(type.start?.({ canvasId, cardId, host: otherHost, near: undefined, signal })).rejects.toMatchObject({
      code: OA_TERMINAL_CANNOT_OPEN, message: dictionaries.zh['refused.host'],
    })
  })

  it('provides ctx.terminal: open, read, follow and close', async () => {
    const started = start()
    await started.plugin.await()
    const { terminal } = started.ctx
    expect(Object.keys(terminal).toSorted()).toEqual(['canPrefill', 'close', 'getSnapshot', 'insertPaths', 'open', 'running', 'subscribe'])
    const opened = await terminal.open({ cwd: '/users/me/project' })
    if (opened.status !== 'opened') throw new Error('The terminal was not opened')
    expect(started.models.started).toEqual([{ place: 'directory:/users/me/project', id: opened.id, launch: {} }])
    expect(terminal.getSnapshot(opened.id)).toMatchObject({ id: opened.id, status: 'starting', isRunning: false })
    const changes = vi.fn()
    const release = terminal.subscribe(opened.id, changes)
    const view = started.models.viewOf(opened.id)
    if (view === undefined) throw new Error('The model has no view of the terminal')
    view.state.set(runningState(opened.id, '/users/me/project'))
    expect(changes).toHaveBeenCalledOnce()
    expect(terminal.getSnapshot(opened.id)).toMatchObject({
      id: opened.id, title: 'zsh', cwd: '/users/me/project', status: 'running', isRunning: true, exitCode: null,
    })
    release()
    expect(await terminal.close(opened.id)).toBe('ended')
    expect(terminal.getSnapshot(opened.id)).toBeUndefined()
    expect(started.canvas.close).toHaveBeenCalledWith(opened.componentId)
  })

  it('refuses through the service too, leaving nothing behind', async () => {
    const started = start()
    await started.plugin.await()
    const messageOf = async (options: OpenTerminalOptions) => {
      const result = await started.ctx.terminal.open(options)
      return result.status === 'rejected' ? result.message : undefined
    }
    expect(await messageOf({ cwd: 'relative' })).toContain('relative')
    expect(await messageOf({ shell: 'no-such-shell' })).toContain('no-such-shell')
    expect(await messageOf({ prefill: 'a\nb' })).toMatch(/several lines|好几行/u)
    expect(started.models.started).toEqual([])
  })

  it('ends the terminal of a tab that was closed on the canvas, with no caller asking', async () => {
    const started = start()
    await started.plugin.await()
    const opened = await started.ctx.terminal.open()
    if (opened.status !== 'opened') throw new Error('The terminal was not opened')
    started.canvas.removeTab(opened.componentId)
    await vi.waitFor(() => { expect(started.models.ended).toEqual([{ place: 'directory:~', id: opened.id }]) })
    expect(started.ctx.terminal.getSnapshot(opened.id)).toBeUndefined()
  })

  it('withdraws the kind, the body and the service when unloaded, letting go of its holds without ending a process', async () => {
    const started = start()
    await started.plugin.await()
    const opened = await started.ctx.terminal.open()
    if (opened.status !== 'opened') throw new Error('The terminal was not opened')
    expect(started.models.held()).toEqual([opened.id])
    await started.plugin.dispose()
    expect(started.ctx.get(TERMINAL_SERVICE)).toBeUndefined()
    expect(started.releaseKind).toHaveBeenCalledOnce()
    expect(started.releaseBody).toHaveBeenCalledOnce()
    expect(started.models.held()).toEqual([])
    expect(started.models.ended).toEqual([])
  })
})

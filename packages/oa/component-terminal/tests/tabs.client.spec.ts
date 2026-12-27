/**
 * The terminal tabs: where a new terminal's tab goes and how an opening is refused, the grid's and 「新建终端」's way
 * in, `ctx.terminal.close`, and what keeps the terminals in step with the canvas shown.
 */
import type { WebTerminalId } from '@deepseek-ai/dsh-api-terminal-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { directoryPlace, HOME_DIRECTORY } from '@deepseek-ai/dsh-session/directory-place'
import type { CanvasId, CardId, ComponentId, ComponentCreateContext } from '@openatelier/canvas/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import { describe, expect, it, vi } from 'vitest'
import type { OpenedTerminal, OpenTerminalOptions } from '../src/client/contract.ts'
import { TERMINAL_KIND } from '../src/client/contract.ts'
import { OA_TERMINAL_CANNOT_OPEN } from '../src/client/error-codes.ts'
import { TerminalSessions } from '../src/client/sessions.ts'
import { TerminalTabs, type TerminalWords } from '../src/client/tabs.ts'
import { FakeCanvas, FakeTerminalModels, infoOf, runningState, type FakeView } from './support/fakes.client.ts'

const home = directoryPlace(HOME_DIRECTORY)
const project = directoryPlace('/users/me/project')
const localHost = brandString<HostId>('this-computer')
const otherHost = brandString<HostId>('that-computer')
const canvasId = brandString<CanvasId>('canvas-a')
const otherCanvasId = brandString<CanvasId>('canvas-b')
const cardId = brandString<CardId>('card-being-made')
const readBackId = 'read-back-terminal' as WebTerminalId

/** The terminal tabs over the canvas and the Host's model, with the window's language as a number a test can change. */
interface Rig {
  readonly models: FakeTerminalModels
  readonly sessions: TerminalSessions
  readonly canvas: FakeCanvas
  readonly trash: SnapshotStore<readonly { readonly id: string }[]>
  readonly language: SnapshotStore<number>
  readonly tabs: TerminalTabs
}

/** The terminal tabs, started afresh. */
function rig(): Rig {
  const models = new FakeTerminalModels()
  const sessions = new TerminalSessions(models)
  const canvas = new FakeCanvas()
  const trash = createSnapshotStore<readonly { readonly id: string }[]>([])
  const language = createSnapshotStore(0)
  // The words tell their reasons apart, and the kind's name carries the number of the language.
  const words: TerminalWords = {
    kind: () => `terminal-${String(language.getSnapshot())}`,
    refusal: (reason, { cwd, shell }) => `${reason}:${cwd ?? shell ?? ''}`,
    revision: language,
  }
  const tabs = new TerminalTabs(sessions, canvas, trash, localHost, words)
  return { models, sessions, canvas, trash, language, tabs }
}

/** The one terminal started so far; fails the test when it is not exactly one. */
function startedTerminal(models: FakeTerminalModels): { readonly place: SessionId; readonly id: WebTerminalId } {
  const [started] = models.started
  if (started === undefined || models.started.length !== 1) {
    throw new Error(`Expected one terminal started, got ${String(models.started.length)}`)
  }
  return started
}

/** What the canvas hands a kind that starts a tab. */
function contextOf(overrides: Partial<ComponentCreateContext> = {}): ComponentCreateContext {
  return { canvasId, cardId, host: localHost, near: undefined, signal: new AbortController().signal, ...overrides }
}

/** Make the Host's model say a terminal is running, as it does once its shell has started. */
function runTerminal(models: FakeTerminalModels, id: WebTerminalId): FakeView {
  const view = models.viewOf(id)
  if (view === undefined) throw new Error(`The model has no view of ${id}`)
  view.state.set(runningState(id))
  return view
}

/** Open a terminal through the tabs; fails the test on a refusal. */
async function openTerminal(tabs: TerminalTabs, options: OpenTerminalOptions = {}): Promise<OpenedTerminal> {
  const opened = await tabs.open(options)
  if (opened.status !== 'opened') throw new Error(`The terminal was not opened: ${opened.reason}`)
  return opened
}

describe('TerminalTabs.open', () => {
  it('opens a terminal in the home directory in a new card beside the focused card, and answers once the tab is placed', async () => {
    const { models, sessions, canvas, tabs } = rig()
    const focusedCard = canvas.addCard({ note: 'the card the person is at' })
    const [focusedTab] = canvas.components.getSnapshot()
    if (focusedTab === undefined) throw new Error('The canvas has no tab')
    canvas.focused.set({ cardId: focusedCard, componentId: focusedTab.id })
    const opened = await openTerminal(tabs)
    expect(models.started).toEqual([{ place: home, id: opened.id, launch: {} }])
    expect(canvas.createCard).toHaveBeenCalledWith({
      near: focusedCard, userInitiated: true, first: { kind: TERMINAL_KIND, mode: 'state', state: { terminalId: opened.id, place: home } },
    })
    expect(canvas.tabOf(opened.id)).toMatchObject({ id: opened.componentId, cardId: opened.cardId })
    // The answer comes with the tab, before the shell runs, and the process is held from then on.
    expect(sessions.snapshotOf(opened.id)?.status).toBe('starting')
    expect(models.held()).toEqual([opened.id])
  })

  it('opens a terminal with no card focused, without saying where the new card goes', async () => {
    const { canvas, tabs } = rig()
    await openTerminal(tabs)
    const [call] = canvas.createCard.mock.calls
    const [options] = call ?? []
    if (options === undefined) throw new Error('No card was asked for')
    expect(options).not.toHaveProperty('near')
  })

  it('starts the shell named, by name or by path, with the command to run first, in the directory given', async () => {
    const { models, tabs } = rig()
    const byName = await openTerminal(tabs, { cwd: '/users/me/project', shell: 'bash', command: 'npm test' })
    expect(models.started).toEqual([{ place: project, id: byName.id, launch: { shellPath: '/bin/bash', command: 'npm test' } }])
    const byPath = await openTerminal(tabs, { cwd: '/users/me/project', shell: '/bin/bash' })
    expect(models.started.at(-1)).toEqual({ place: project, id: byPath.id, launch: { shellPath: '/bin/bash' } })
  })

  it.each([
    { name: 'a drive letter and a backslash', directory: 'C:\\Users\\me' },
    { name: 'a drive letter and a slash', directory: 'C:/Users/me' },
    { name: 'a network root', directory: '\\\\server\\share' },
  ])('opens in a directory on Windows given as $name', async ({ directory }) => {
    const { models, tabs } = rig()
    await openTerminal(tabs, { cwd: directory })
    expect(startedTerminal(models).place).toBe(directoryPlace(directory))
  })

  it('puts the terminal in the card asked for, as a new tab of it', async () => {
    const { canvas, tabs } = rig()
    const card = canvas.addCard({ note: 'an open card' })
    const opened = await openTerminal(tabs, { cardId: card })
    expect(canvas.addComponent).toHaveBeenCalledWith(
      card, { kind: TERMINAL_KIND, mode: 'state', state: { terminalId: opened.id, place: home } }, { userInitiated: true },
    )
    expect(canvas.createCard).not.toHaveBeenCalled()
    expect(canvas.tabOf(opened.id)).toMatchObject({ id: opened.componentId, cardId: card })
  })

  it.each([
    { name: 'a directory given relative', options: { cwd: 'relative/path' }, reason: 'relative-directory' },
    { name: 'an empty directory', options: { cwd: '' }, reason: 'relative-directory' },
    { name: 'the home mark in place of a directory', options: { cwd: '~' }, reason: 'relative-directory' },
    { name: 'a shell that is not installed, by name', options: { shell: 'fish' }, reason: 'shell-unavailable' },
    { name: 'a shell that is not installed, by path', options: { shell: '/usr/local/bin/fish' }, reason: 'shell-unavailable' },
  ])('refuses $name, starting nothing and asking the canvas for nothing', async ({ options, reason }) => {
    const { models, canvas, tabs } = rig()
    expect(await tabs.open(options)).toEqual({ status: 'rejected', reason, message: `${reason}:${options.cwd ?? options.shell ?? ''}` })
    expect(models.started).toEqual([])
    expect(canvas.createCard).not.toHaveBeenCalled()
    expect(canvas.addComponent).not.toHaveBeenCalled()
  })

  it('refuses the shell before looking at the card, whichever is wrong with the card', async () => {
    const { canvas, tabs } = rig()
    expect(await tabs.open({ cardId: brandString<CardId>('no-such-card'), shell: 'fish' })).toEqual({ status: 'rejected', reason: 'shell-unavailable', message: 'shell-unavailable:fish' })
    expect(canvas.addComponent).not.toHaveBeenCalled()
  })

  it('ends the terminal it started when the canvas would not make it a card, and answers that there is no card', async () => {
    const { models, sessions, canvas, tabs } = rig()
    canvas.refuseNext = true
    expect(await tabs.open()).toEqual({ status: 'rejected', reason: 'no-card', message: 'no-card:' })
    expect(models.ended).toEqual([{ place: home, id: startedTerminal(models).id }])
    expect(sessions.all()).toEqual([])
    expect(models.held()).toEqual([])
  })

  it('ends the terminal it started for a card that is closed, and answers that there is no card', async () => {
    const { models, sessions, canvas, tabs } = rig()
    const closedCard = canvas.addCard({ note: 'a card' })
    canvas.closeCard(closedCard)
    expect(await tabs.open({ cardId: closedCard })).toEqual({ status: 'rejected', reason: 'no-card', message: 'no-card:' })
    expect(models.ended).toEqual([{ place: home, id: startedTerminal(models).id }])
    expect(sessions.all()).toEqual([])
    expect(models.held()).toEqual([])
  })
})

describe('TerminalTabs.start', () => {
  it('hands the canvas the state of a terminal it starts for a grid tab, in the home directory, and holds the process', async () => {
    const { models, sessions, tabs } = rig()
    const controller = new AbortController()
    const state = await tabs.start(contextOf({ signal: controller.signal }))
    const started = startedTerminal(models)
    expect(state).toEqual({ terminalId: started.id, place: home })
    // Nothing ends it while the canvas makes the tab, and the Host is asked to keep the process from the start.
    expect(models.ended).toEqual([])
    expect(models.held()).toEqual([started.id])
    expect(sessions.get(started.id)?.isAwaitingTab).toBe(true)
  })

  it('starts a copied tab in the directory of the terminal tab it is copied from', async () => {
    const { models, canvas, tabs } = rig()
    canvas.addCard({ terminalId: 'in-project' as WebTerminalId, place: project }, { terminalId: 'at-home' as WebTerminalId, place: home }, { note: 'not a terminal' })
    const inProject = canvas.tabOf('in-project' as WebTerminalId)
    const atHome = canvas.tabOf('at-home' as WebTerminalId)
    const [notATerminal] = canvas.components.getSnapshot().slice(2)
    if (inProject === undefined || atHome === undefined || notATerminal === undefined) throw new Error('The tabs were not made')
    await tabs.start(contextOf({ near: inProject.id }))
    expect(models.started.at(-1)?.place).toBe(project)
    // The home directory is where a terminal goes without a directory, so it names none.
    await tabs.start(contextOf({ near: atHome.id }))
    expect(models.started.at(-1)?.place).toBe(home)
    await tabs.start(contextOf({ near: notATerminal.id }))
    expect(models.started.at(-1)?.place).toBe(home)
  })

  it('refuses a tab on another computer, saying so, and starts nothing', async () => {
    const { models, tabs } = rig()
    await expect(tabs.start(contextOf({ host: otherHost }))).rejects.toMatchObject({
      code: OA_TERMINAL_CANNOT_OPEN, message: 'another-host:',
    })
    expect(models.started).toEqual([])
  })

  it('leaves the grid tab as it is, and ends the terminal, when the canvas gave the making up already', async () => {
    const { models, sessions, tabs } = rig()
    const controller = new AbortController()
    controller.abort()
    expect(await tabs.start(contextOf({ signal: controller.signal }))).toBeUndefined()
    expect(models.ended).toEqual([{ place: home, id: startedTerminal(models).id }])
    expect(sessions.all()).toEqual([])
    expect(models.held()).toEqual([])
  })

  it('ends the terminal, once the making is over, that got no tab', async () => {
    const { models, sessions, tabs } = rig()
    const controller = new AbortController()
    const state = await tabs.start(contextOf({ signal: controller.signal }))
    if (state === undefined) throw new Error('The state was not handed over')
    controller.abort()
    await vi.waitFor(() => { expect(models.ended).toEqual([{ place: home, id: state.terminalId }]) })
    expect(sessions.all()).toEqual([])
    expect(models.held()).toEqual([])
  })

  it('keeps the terminal whose tab the canvas made, though the making is over', async () => {
    const { models, sessions, canvas, tabs } = rig()
    const controller = new AbortController()
    const state = await tabs.start(contextOf({ signal: controller.signal }))
    if (state === undefined) throw new Error('The state was not handed over')
    canvas.addCard(state)
    controller.abort()
    await vi.waitFor(() => { expect(sessions.get(state.terminalId)?.isAwaitingTab).toBe(false) })
    expect(models.ended).toEqual([])
    expect(models.held()).toEqual([state.terminalId])
  })

  it('knows the terminal a tab read back from the canvas records names, asking the Host for it once', () => {
    const { models, tabs } = rig()
    const state = { terminalId: readBackId, place: project }
    expect(tabs.sessionOf(state).id).toBe(readBackId)
    expect(tabs.sessionOf(state)).toBe(tabs.sessionOf(state))
    expect(models.found).toEqual([{ place: project, id: readBackId }])
    expect(models.started).toEqual([])
  })
})

describe('TerminalTabs.replace', () => {
  const gone = { terminalId: 'gone' as WebTerminalId, place: project }

  it('puts a new terminal in the tab whose own is gone, where that one was opened, and ends the old one once the state is written', async () => {
    const { models, sessions, tabs } = rig()
    tabs.sessionOf(gone)
    const write = vi.fn(async () => ({ status: 'written' as const }))
    const opened = await tabs.replace(gone, write)
    const started = startedTerminal(models)
    expect(opened).toBe(started.id)
    expect(models.started[0]?.place).toBe(project)
    expect(write).toHaveBeenCalledWith({ terminalId: started.id, place: project })
    expect(models.ended).toEqual([{ place: project, id: gone.terminalId }])
    expect(sessions.get(started.id)?.isAwaitingTab).toBe(false)
    expect(models.held()).toEqual([started.id])
  })

  it.each([
    { name: 'was opened in the home directory', place: home, directory: home },
    { name: 'names no directory of the Host', place: brandString<SessionId>('directory:'), directory: home },
  ])('puts the new terminal in the home directory when the tab $name', async ({ place }) => {
    const { models, tabs } = rig()
    const write = vi.fn(async () => ({ status: 'written' as const }))
    await tabs.replace({ terminalId: 'gone' as WebTerminalId, place }, write)
    expect(startedTerminal(models).place).toBe(home)
  })

  it('ends the new terminal again, and the old one not, when the tab would not take its state', async () => {
    const { models, sessions, tabs } = rig()
    tabs.sessionOf(gone)
    const write = vi.fn(async () => ({ status: 'rejected' as const, reason: 'missing' as const }))
    expect(await tabs.replace(gone, write)).toBeUndefined()
    expect(models.ended).toEqual([{ place: project, id: startedTerminal(models).id }])
    expect(sessions.get(gone.terminalId)).toBeDefined()
  })
})

describe('TerminalTabs.close', () => {
  it('ends the terminal and closes its tab, and takes the process out of the holds', async () => {
    const { models, sessions, canvas, tabs } = rig()
    const opened = await openTerminal(tabs)
    expect(await tabs.close(opened.id)).toBe('ended')
    expect(models.ended).toEqual([{ place: home, id: opened.id }])
    expect(canvas.close).toHaveBeenCalledWith(opened.componentId)
    expect(sessions.get(opened.id)).toBeUndefined()
    expect(models.held()).toEqual([])
  })

  it('answers ended, touching nothing, for a terminal this window does not know', async () => {
    const { models, canvas, tabs } = rig()
    expect(await tabs.close('opened-elsewhere' as WebTerminalId)).toBe('ended')
    expect(models.ended).toEqual([])
    expect(canvas.close).not.toHaveBeenCalled()
  })

  it('closes no tab for a terminal whose tab was not placed', async () => {
    const { models, canvas, tabs } = rig()
    const state = await tabs.start(contextOf())
    if (state === undefined) throw new Error('The state was not handed over')
    expect(await tabs.close(state.terminalId)).toBe('ended')
    expect(models.ended).toEqual([{ place: home, id: state.terminalId }])
    expect(canvas.close).not.toHaveBeenCalled()
  })

  it('answers failed when the Host could not end the process', async () => {
    const { models, tabs } = rig()
    const opened = await openTerminal(tabs)
    models.closeOutcome = 'failed'
    expect(await tabs.close(opened.id)).toBe('failed')
  })
})

describe('TerminalTabs.watch', () => {
  it('ends a terminal whose tab was closed, and takes its process out of the holds', async () => {
    const { models, sessions, canvas, tabs } = rig()
    const opened = await openTerminal(tabs)
    const release = tabs.watch()
    expect(models.ended).toEqual([])
    canvas.removeTab(opened.componentId)
    await vi.waitFor(() => { expect(models.ended).toEqual([{ place: home, id: opened.id }]) })
    expect(sessions.get(opened.id)).toBeUndefined()
    await vi.waitFor(() => { expect(models.held()).toEqual([]) })
    release()
  })

  it('ends every terminal of a card that closed', async () => {
    const { models, canvas, tabs } = rig()
    const first = await openTerminal(tabs)
    const second = await openTerminal(tabs, { cardId: first.cardId })
    const release = tabs.watch()
    canvas.closeCard(first.cardId)
    await vi.waitFor(() => {
      expect(models.ended.map(ended => ended.id).toSorted()).toEqual([first.id, second.id].toSorted())
    })
    release()
  })

  it.each(['before', 'after'])('keeps the closed model when the card reopens %s the Host answers', async (when) => {
    const { models, sessions, canvas, tabs } = rig()
    const opened = await openTerminal(tabs)
    const view = runTerminal(models, opened.id)
    const release = tabs.watch()
    const open = canvas.components.getSnapshot()
    const end = vi.spyOn(sessions, 'end')
    const answer = Promise.withResolvers<undefined>()
    const close = models.close.bind(models)
    vi.spyOn(models, 'close').mockImplementation(async (...args) => {
      await answer.promise
      view.state.set({ ...runningState(opened.id), phase: 'closed', writable: false })
      return close(...args)
    })
    canvas.closeCard(opened.cardId)
    const state = { place: home, terminalId: opened.id }
    if (when === 'before') {
      canvas.components.set(open)
      expect(tabs.sessionOf(state).view).toBe(view)
    }
    answer.resolve(undefined)
    await expect(end.mock.results[0]?.value).resolves.toBe('ended')
    expect(sessions.snapshotOf(opened.id)).toBeUndefined()
    if (when === 'after') canvas.components.set(open)
    expect(tabs.sessionOf(state).view.state.getSnapshot().phase).toBe('closed')
    expect(tabs.titleOf(opened.id).getSnapshot()).toBe('terminal-0')
    expect(models.found).toEqual([])
    expect(models.held()).toEqual([])
    canvas.removeTab(opened.componentId)
    await expect(end.mock.results.at(-1)?.value).resolves.toBe('ended')
    expect(sessions.get(opened.id)).toBeUndefined()
    expect(models.ended).toEqual([{ place: home, id: opened.id }])
    release()
  })

  it('leaves a card saved closed alone until it reopens in a fresh window', () => {
    const { models, canvas, tabs } = rig()
    const card = canvas.addCard({ terminalId: readBackId, place: project })
    const open = canvas.components.getSnapshot()
    canvas.closeCard(card)
    const release = tabs.watch()
    expect(models.found).toEqual([])
    expect(models.ended).toEqual([])
    canvas.components.set(open)
    expect(models.found).toEqual([{ place: project, id: readBackId }])
    expect(models.started).toEqual([])
    release()
  })

  it('knows a terminal whose tab was opened in another window, and holds its process', () => {
    const { models, canvas, tabs } = rig()
    canvas.addCard({ terminalId: readBackId, place: project })
    const release = tabs.watch()
    expect(models.found).toEqual([{ place: project, id: readBackId }])
    expect(models.held()).toEqual([readBackId])
    expect(models.ended).toEqual([])
    // Released, it lets go of the holds without ending a process.
    release()
    expect(models.held()).toEqual([])
    expect(models.ended).toEqual([])
  })

  it('keeps a terminal whose tab is on a canvas the window is not showing', async () => {
    const { models, sessions, canvas, tabs } = rig()
    const opened = await openTerminal(tabs)
    const tabsOfCanvas = canvas.components.getSnapshot()
    const release = tabs.watch()
    canvas.currentCanvas.set(otherCanvasId)
    canvas.components.set([])
    await Promise.resolve()
    expect(models.ended).toEqual([])
    expect(sessions.get(opened.id)).toBeDefined()
    canvas.currentCanvas.set(canvasId)
    canvas.components.set(tabsOfCanvas)
    expect(models.ended).toEqual([])
    release()
  })

  it('ends a terminal whose canvas was put in the trash', async () => {
    const { models, canvas, trash, tabs } = rig()
    const opened = await openTerminal(tabs)
    const release = tabs.watch()
    canvas.currentCanvas.set(otherCanvasId)
    canvas.components.set([])
    expect(models.ended).toEqual([])
    trash.set([{ id: canvasId }])
    expect(models.ended).toEqual([{ place: home, id: opened.id }])
    release()
  })

  it('keeps a terminal whose canvas was left while the Host had not answered for its tab yet', async () => {
    const { models, canvas, tabs } = rig()
    const release = tabs.watch()
    const show = canvas.createCard.getMockImplementation()
    if (show === undefined) throw new Error('The fake canvas makes no cards')
    // As the canvas writes: the tab shows at once, the answer comes later.
    let answer = (): void => {}
    const answered = new Promise<void>((resolve) => { answer = resolve })
    canvas.createCard.mockImplementationOnce(async (options) => {
      const result = await show(options)
      await answered
      return result
    })
    const opening = openTerminal(tabs)
    await vi.waitFor(() => { expect(canvas.components.getSnapshot()).toHaveLength(1) })
    canvas.currentCanvas.set(otherCanvasId)
    canvas.components.set([])
    answer()
    await opening
    canvas.components.set([])
    expect(models.ended).toEqual([])
    release()
  })
})

describe('TerminalTabs.titleOf and unfinishedOf', () => {
  it('names a tab by the kind before its terminal has a title, by the title then, by the kind once the terminal is gone, each in the language now', async () => {
    const { models, language, tabs } = rig()
    const opened = await openTerminal(tabs)
    const title = tabs.titleOf(opened.id)
    const names: string[] = []
    const release = title.subscribe(() => { names.push(title.getSnapshot()) })
    expect(title.getSnapshot()).toBe('terminal-0')
    language.set(1)
    expect(title.getSnapshot()).toBe('terminal-1')
    runTerminal(models, opened.id)
    expect(title.getSnapshot()).toBe('zsh')
    // A title of the terminal's own is not in any language of the window's.
    language.set(2)
    expect(title.getSnapshot()).toBe('zsh')
    await tabs.close(opened.id)
    expect(title.getSnapshot()).toBe('terminal-2')
    expect(names).toEqual(['terminal-1', 'zsh', 'terminal-2'])
    release()
  })

  it('tells the canvas of the running process while there is one, and of nothing else', async () => {
    const { models, tabs } = rig()
    const opened = await openTerminal(tabs)
    const unfinished = tabs.unfinishedOf(opened.id)
    expect(unfinished.getSnapshot()).toBeUndefined()
    runTerminal(models, opened.id)
    expect(unfinished.getSnapshot()).toEqual({ kind: 'running', detail: 'zsh' })
    const view = models.viewOf(opened.id)
    if (view === undefined) throw new Error('The model has no view of the terminal')
    view.state.set({ ...runningState(opened.id), info: { ...infoOf(opened.id), state: 'exited', exitCode: 0 } })
    expect(unfinished.getSnapshot()).toBeUndefined()
    await tabs.close(opened.id)
    expect(unfinished.getSnapshot()).toBeUndefined()
  })
})

it('places a conversation terminal by its link rule and leaves writing the prefilled command to the Host', async () => {
  const { tabs, models, canvas } = rig()
  const from = brandString<ComponentId>('chat')
  const opened = await openTerminal(tabs, { cwd: '/work', from, prefill: 'echo hello' })
  expect(models.started[0]?.launch).toEqual({ prefill: 'echo hello' })
  expect(canvas.open).toHaveBeenCalledWith(
    { scene: 'openatelier.chat/terminal', target: { terminalId: opened.id, place: directoryPlace('/work') } },
    { from, userInitiated: true },
  )
  const view = runTerminal(models, opened.id)
  view.state.set(runningState(opened.id))
  // A writable terminal need not have a shell at its prompt, so the window writes nothing itself.
  expect(view.write).not.toHaveBeenCalled()
})

it('refuses a prefill that could submit itself or read as another command, before starting anything', async () => {
  const { tabs, models } = rig()
  const refused = { status: 'rejected', reason: 'invalid-prefill', message: 'invalid-prefill:' }
  for (const prefill of ['a\rb', 'a\nb', 'a\u001bb', 'a\tb', 'a\u200bb', 'a\u202eb', 'a\u2028b']) {
    expect(await tabs.open({ prefill })).toEqual(refused)
  }
  expect(await tabs.open({ prefill: 'ls', command: 'pwd' })).toEqual(refused)
  expect(models.started).toEqual([])
})

// @vitest-environment jsdom
/**
 * A terminal tab with a stand-in emulator: what it says in each state of its terminal, the input its screen sends
 * (typed, pasted, composed with an input method), the size it asks for, its colors, and where the keyboard goes on the
 * canvas. The screen's cases came over with the screen, from the DSH sidebar terminal's tests, which stay with that
 * package; the keyboard is this package's own, as a canvas tab is shown and focused otherwise than a sidebar pane.
 */
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { DEFAULT_COMPONENT_LOOK, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ComponentLook, ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { TerminalViewState } from '@deepseek-ai/dsh-api-terminal-controller/client'
import { directoryPlace, HOME_DIRECTORY } from '@deepseek-ai/dsh-session/directory-place'
import type { WebTerminalId } from '@deepseek-ai/dsh-api-terminal-controller/types'
import type {
  CanvasComponentInfo, CardId, ComponentId, ComponentWriteResult, FocusRequest,
} from '@openatelier/canvas/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalKind, TerminalState } from '../src/client/contract.ts'
import { TERMINAL_KIND } from '../src/client/contract.ts'
import { en, zh } from '../src/client/locales.ts'
import { TerminalSessions } from '../src/client/sessions.ts'
import { TerminalTabs, type TerminalWords } from '../src/client/tabs.ts'
import { TerminalTab } from '../src/client/view/TerminalTab.tsx'
import { FakeCanvas, FakeTerminalModels, environmentOf, infoOf, runningState } from './support/fakes.client.ts'
import { fake, FakeTerminal, type FakeTerminal as Emulator } from './support/fake-xterm.client.ts'

vi.mock('@xterm/xterm', () => ({ Terminal: vi.fn(function (options: object) { return new FakeTerminal(options) }) }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { proposeDimensions() { return fake.dimensions } } }))

const terminalId = 'terminal-1' as WebTerminalId
const home = directoryPlace(HOME_DIRECTORY)
const project = directoryPlace('/users/me/project')
const localHost = brandString<HostId>('this-computer')
const componentId = brandString<ComponentId>('tab-1')
const cardId = brandString<CardId>('card-1')
const words: TerminalWords = {
  kind: () => 'terminal', refusal: reason => reason, revision: { getSnapshot: () => 0, subscribe: () => () => {} },
}
const idle: TerminalViewState = { phase: 'idle', writable: false, environment: environmentOf('/workspace') }
const running: TerminalViewState = runningState(terminalId, '/workspace')
/** The built-in emulator stack the screen names when the theme names no terminal font of its own. */
const BUILT_IN_FONT_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const darkTheme: ThemeSnapshot = {
  preference: 'dark', allowedPreferences: ['light', 'dark', 'system'], fontSizes: { interface: 13, text: 14, code: 12 },
  fontFamilies: { text: '', code: '' }, codeLook: DEFAULT_COMPONENT_LOOK.code, overrides: {}, active: { id: 'dark', colorScheme: 'dark', tokens: {} }, themes: [], revision: 0,
}
/** The window's colors in the dark theme, as the screen reads them off its own element. */
const darkColors = { backgroundColor: 'rgb(23, 25, 29)', color: 'rgb(231, 233, 238)' }
/** A light theme's colors, for a change of theme. */
const lightColors = { backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(23, 25, 29)' }

let measure: (() => void) | undefined
const disconnect = vi.fn()
let boxWidth = 800
let boxHeight = 600
beforeEach(() => {
  fake.terminals.length = 0
  fake.dimensions = { cols: 120, rows: 40 }
  boxWidth = 800
  boxHeight = 600
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => boxWidth)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => boxHeight)
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { measure = callback }
    observe(): void {}
    disconnect(): void { disconnect() }
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  disconnect.mockClear()
  measure = undefined
})

/** A value that never changes, as an observable. */
function fixed<T>(value: T): HostObservable<T> {
  return { getSnapshot: () => value, subscribe: () => () => {} }
}

/** The tab as the canvas hands it to its body, with a terminal the test moves, and what the body asked of the canvas. */
function mountTab(state: TerminalViewState, place = home) {
  const models = new FakeTerminalModels()
  const sessions = new TerminalSessions(models)
  const canvas = new FakeCanvas()
  const trash = createSnapshotStore<readonly { readonly id: string }[]>([])
  const tabs = new TerminalTabs(sessions, canvas, trash, localHost, words)
  let shown: TerminalState = { terminalId, place }
  let wordsOfWindow = makeTranslate(en)
  let theme = darkTheme
  let look = DEFAULT_COMPONENT_LOOK
  const visible = createSnapshotStore(true)
  const focusRequest = createSnapshotStore<FocusRequest>({ seq: 0, taken: 0 })
  const claimFocus = vi.fn()
  const focusTaken = vi.fn((seq: number): void => {
    focusRequest.set({ seq: focusRequest.getSnapshot().seq, taken: seq })
  })
  // The canvas takes the new state, as it does for a tab whose own terminal is gone.
  /** What the tab asked the canvas to write, in order: the state of each new terminal it opened. */
  const writtenStates: TerminalState[] = []
  const setState = vi.fn<(next: TerminalState) => Promise<ComponentWriteResult>>(async (next) => {
    writtenStates.push(next)
    shown = next
    return { status: 'written' }
  })
  const info: CanvasComponentInfo<TerminalKind> = {
    component: {
      id: componentId, cardId, kind: TERMINAL_KIND, hostId: undefined,
      get state(): TerminalState { return shown },
      selected: fixed(true), visible, viewed: fixed(true), focused: fixed(true), focusRequest, signal: new AbortController().signal,
    },
    actions: { setState, close: vi.fn(async () => true), claimFocus, focusTaken },
  }
  // The canvas's hooks are generic only so that a body can name its kind and pick a part of the theme.
  const props: ComponentProps<typeof TerminalTab> = {
    useComponentInfo: (() => info) as ComponentProps<typeof TerminalTab>['useComponentInfo'],
    useTheme: ((select: (value: ThemeSnapshot) => unknown) => select(theme)) as ComponentProps<typeof TerminalTab>['useTheme'],
    useLook: select => select(look),
    tabs,
    t: (key, params) => wordsOfWindow(key, params),
  }
  const draw = (): ReturnType<typeof render> => render(<TerminalTab {...props} />)
  tabs.sessionOf({ terminalId, place })
  const model = models.viewOf(terminalId)
  if (model === undefined) throw new Error('The model was not asked for the terminal')
  model.state.set(state)
  const view = draw()
  return {
    view, model, models, claimFocus, focusTaken, setState, writtenStates,
    /** Move the terminal to another state, as the Host does, and draw before returning. */
    set: (next: TerminalViewState): void => { act(() => { model.state.set(next) }) },
    /** Wait for the screen, which comes in a chunk of its own, and give its emulator. */
    screenOf: async (): Promise<Emulator> => {
      await waitFor(() => { if (fake.terminals.length === 0) throw new Error('The screen is not up yet') })
      const [terminal] = fake.terminals
      if (terminal === undefined) throw new Error('No emulator was made')
      return terminal
    },
    show: (isVisible: boolean): void => { act(() => { visible.set(isVisible) }) },
    requestKeyboard: (seq: number): void => { act(() => { focusRequest.set({ seq, taken: focusRequest.getSnapshot().taken }) }) },
    changeTheme: (next: Partial<ThemeSnapshot> = {}): void => {
      theme = { ...theme, ...next, revision: theme.revision + 1 }
      view.rerender(<TerminalTab {...props} />)
    },
    changeLook: (next: Partial<ComponentLook['values']>): void => {
      look = { ...look, values: { ...look.values, ...next } }
      view.rerender(<TerminalTab {...props} />)
    },
    speak: (dictionary: Record<string, string>): void => {
      wordsOfWindow = makeTranslate(dictionary)
      view.rerender(<TerminalTab {...props} />)
    },
  }
}

/** What the tab's status line says now. */
function statusOf(view: ReturnType<typeof render>): string {
  return view.getByRole('status').textContent ?? ''
}

/** Dispatch the browser input event an input method produces for committed, non-composing text. */
function imeInsert(textarea: HTMLTextAreaElement, init: { data?: string | null; inputType?: string; isComposing?: boolean } = {}): void {
  textarea.dispatchEvent(new InputEvent('input', {
    data: init.data === undefined ? ' ' : init.data,
    inputType: init.inputType ?? 'insertText',
    isComposing: init.isComposing ?? false,
    bubbles: true,
    composed: true,
  }))
}
const flushTimers = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

/** The emulator's textarea, which the screen gives the keyboard. */
function textareaOf(terminal: Emulator): HTMLTextAreaElement {
  const textarea = terminal.textarea
  if (textarea === undefined) throw new Error('The emulator has no textarea')
  return textarea
}

describe('the terminal tab', () => {
  it('says what it is doing while starting, and offers a retry only once starting failed', () => {
    const h = mountTab({ ...idle, phase: 'loading', environment: undefined })
    expect(h.model.mount).toHaveBeenCalledOnce()
    expect(statusOf(h.view)).toBe(en.loading)
    expect(h.view.queryByRole('button')).toBeNull()
    h.set({ ...idle, phase: 'failed', error: 'unavailable' })
    expect(h.view.getByRole('alert').textContent).toContain('unavailable')
    fireEvent.click(h.view.getByRole('button', { name: en.retry }))
    expect(h.model.refresh).toHaveBeenCalledOnce()
    h.set({ ...idle, phase: 'disconnected' })
    fireEvent.click(h.view.getByRole('button', { name: en.reconnect }))
    expect(h.model.refresh).toHaveBeenCalledTimes(2)
    h.set({ ...idle, phase: 'creating' })
    expect(statusOf(h.view)).toBe(en.creating)
    h.set({ ...idle, phase: 'closing' })
    expect(h.view.queryByRole('status')).toBeNull()
    expect(h.view.queryByRole('button')).toBeNull()
    expect(h.model.mount).toHaveBeenCalledOnce()
  })

  it('shows only the screen while the terminal runs, attaches to the terminal on mounting and lets go on unmounting', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    expect(textareaOf(terminal).getAttribute('aria-label')).toBe(en.kind)
    expect(h.view.queryByRole('status')).toBeNull()
    expect(h.view.queryByRole('button')).toBeNull()
    expect(h.view.container.querySelector('header')).toBeNull()
    expect(h.view.container.textContent).not.toContain('/workspace')
    h.view.unmount()
    expect(h.model.unmounted).toHaveBeenCalledOnce()
  })

  it('says when it is connecting, read-only, out of reach, closed or ended, and offers the way back each time', async () => {
    const info = infoOf(terminalId, '/workspace')
    const h = mountTab({ ...idle, info, phase: 'connecting' })
    const terminal = await h.screenOf()
    expect(statusOf(h.view)).toBe(en.connecting)
    h.set({ ...idle, info, phase: 'connected' })
    expect(statusOf(h.view)).toContain(en.readonly)
    expect(terminal.options.disableStdin).toBe(true)
    fireEvent.click(h.view.getByRole('button', { name: en.control }))
    expect(h.model.connect).toHaveBeenCalledOnce()
    for (const phase of ['disconnected', 'failed'] as const) {
      h.set({ ...idle, info, phase })
      fireEvent.click(h.view.getByRole('button', { name: en.reconnect }))
    }
    expect(h.model.connect).toHaveBeenCalledTimes(3)
    h.set({ ...idle, info, phase: 'closed' })
    expect(statusOf(h.view)).toContain(en.closed)
    expect(h.view.getByRole('button', { name: en.new })).toBeDefined()
    h.set({ ...idle, info: { ...info, state: 'exited', exitCode: 5 }, phase: 'connected' })
    expect(statusOf(h.view)).toContain('Process exited (5)')
    h.set({ ...idle, info: { ...info, state: 'exited', error: 'provider stopped' }, phase: 'connected' })
    expect(statusOf(h.view)).toContain('Process exited (—)')
    expect(h.view.getByRole('alert').textContent).toContain('provider stopped')
    h.set({ ...idle, info: { ...info, state: 'failed', error: 'provider unreachable' }, phase: 'connected' })
    expect(statusOf(h.view)).toBe(en.unavailable)
  })

  it('offers to copy the command the shell showed no prompt for, and puts the line away once it was copied', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { clipboard: { writeText } }))
    const h = mountTab(running)
    expect(h.view.container.querySelector('[data-oa-unwritten-prefill]')).toBeNull()
    h.set({ ...running, info: { ...infoOf(terminalId, '/workspace'), unwrittenPrefill: 'yarn build' } })
    expect(statusOf(h.view)).toContain(en['prefill.unwritten'])
    fireEvent.click(h.view.getByRole('button', { name: en['prefill.copy'] }))
    await waitFor(() => { expect(h.view.getByRole('button', { name: en['prefill.copied'] })).toBeDefined() })
    expect(writeText).toHaveBeenCalledWith('yarn build')
    await waitFor(() => { expect(h.view.queryByRole('status')).toBeNull() }, { timeout: 3000 })
  })

  it('says a terminal the Host no longer has is gone, and opens a new one in the tab that ends the old and takes the keyboard', async () => {
    const h = mountTab({ phase: 'failed', writable: false, issue: 'missingTerminal' })
    expect(h.view.getByRole('alert').textContent).toBe(en.missingTerminal)
    expect(h.view.container.firstElementChild?.getAttribute('data-oa-terminal')).toBe('missing')
    fireEvent.click(h.view.getByRole('button', { name: en.new }))
    await waitFor(() => { expect(h.setState).toHaveBeenCalledOnce() })
    const [written] = h.writtenStates
    if (written === undefined) throw new Error('No state was written')
    // The tab was opened in the home directory, and so is the terminal that takes its place.
    expect(written.place).toBe(home)
    expect(written.terminalId).not.toBe(terminalId)
    expect(typeof written.terminalId).toBe('string')
    await waitFor(() => { expect(h.models.ended).toEqual([{ place: home, id: terminalId }]) })
    // The canvas shows the written state. The Host has the new terminal running: a new screen is made, and the keyboard is its.
    const view = h.models.viewOf(written.terminalId)
    if (view === undefined) throw new Error('The model has no view of the new terminal')
    view.state.set(runningState(written.terminalId, '/users/me'))
    const terminal = await h.screenOf()
    await waitFor(() => { expect(terminal.focus).toHaveBeenCalledOnce() })
    expect(h.claimFocus).toHaveBeenCalledOnce()
    expect(h.view.queryByRole('alert')).toBeNull()
    expect(h.view.getByRole('textbox', { name: en.kind })).toBeDefined()
  })

  it('opens the new terminal where the tab\'s own was opened', async () => {
    const h = mountTab({ ...idle, info: { ...infoOf(terminalId, '/users/me/project'), state: 'exited', exitCode: 0 }, phase: 'connected' }, project)
    await h.screenOf()
    fireEvent.click(h.view.getByRole('button', { name: en.new }))
    await waitFor(() => { expect(h.setState).toHaveBeenCalledOnce() })
    expect(h.writtenStates).toHaveLength(1)
    expect(h.writtenStates[0]?.place).toBe(project)
    expect(h.writtenStates[0]?.terminalId).not.toBe(terminalId)
  })

  it('leaves the tab as it is when the canvas would not take the new terminal, ending that one', async () => {
    const h = mountTab({ ...idle, info: { ...infoOf(terminalId), state: 'exited', exitCode: 0 }, phase: 'connected' })
    await h.screenOf()
    h.setState.mockResolvedValueOnce({ status: 'rejected', reason: 'missing' })
    fireEvent.click(h.view.getByRole('button', { name: en.new }))
    await waitFor(() => { expect(h.models.ended).toHaveLength(1) })
    expect(h.models.ended[0]?.id).not.toBe(terminalId)
    expect(h.claimFocus).not.toHaveBeenCalled()
  })
})

describe('the keyboard of a terminal tab', () => {
  it('takes the keyboard for a request of the canvas, as often as the canvas asks, and says each is taken', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    expect(terminal.focus).not.toHaveBeenCalled()
    h.requestKeyboard(1)
    await waitFor(() => { expect(terminal.focus).toHaveBeenCalledOnce() })
    expect(h.focusTaken).toHaveBeenCalledWith(1)
    // The request already taken is not another one.
    h.requestKeyboard(1)
    h.show(false)
    h.show(true)
    await flushTimers()
    expect(terminal.focus).toHaveBeenCalledOnce()
    h.requestKeyboard(2)
    await waitFor(() => { expect(terminal.focus).toHaveBeenCalledTimes(2) })
    expect(h.focusTaken).toHaveBeenLastCalledWith(2)
  })

  it('keeps a request made before the screen could take the keyboard, and takes it once it can', async () => {
    const h = mountTab({ ...idle, info: infoOf(terminalId), phase: 'connecting' })
    h.requestKeyboard(1)
    const terminal = await h.screenOf()
    expect(terminal.focus).not.toHaveBeenCalled()
    h.set(running)
    await waitFor(() => { expect(terminal.focus).toHaveBeenCalledOnce() })
    expect(h.focusTaken).toHaveBeenCalledWith(1)
  })

  it('never takes the keyboard only because it is shown again and writable: the keys stay where the person left them', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    expect(terminal.focus).not.toHaveBeenCalled()
    // Out of the canvas's ring and back, and attached again: shown and writable once more.
    h.show(false)
    h.set({ ...running, phase: 'connected', writable: false })
    h.show(true)
    h.set(running)
    await flushTimers()
    expect(terminal.focus).not.toHaveBeenCalled()
    expect(h.claimFocus).not.toHaveBeenCalled()
  })

  it('tells the canvas when the person focuses the screen', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    fireEvent.focusIn(textareaOf(terminal))
    expect(h.claimFocus).toHaveBeenCalledOnce()
  })
})

describe('the screen', () => {
  it('keeps one emulator while the title and the language change, applies each frame once, and lets go on unmounting', async () => {
    const info = infoOf(terminalId, '/workspace')
    const snapshot: TerminalViewState = {
      ...idle, info, phase: 'connected', writable: true,
      render: { revision: 1, frame: { type: 'snapshot', writable: true, sequence: 0, info, screen: 'restored' } },
    }
    const h = mountTab(snapshot)
    const terminal = await h.screenOf()
    expect(terminal.reset).toHaveBeenCalledOnce()
    expect(terminal.write).toHaveBeenCalledWith('restored', expect.any(Function))
    expect(h.model.acknowledge).toHaveBeenCalledWith(1)
    terminal.emitData('help\t')
    expect(h.model.write).toHaveBeenCalledWith('help\t', false)
    h.set({ ...snapshot, render: { revision: 2, frame: { type: 'output', sequence: 1, data: 'live' } } })
    await waitFor(() => { expect(terminal.write).toHaveBeenCalledWith('live', expect.any(Function)) })
    // A frame delivered twice is written once.
    h.set({ ...snapshot, render: { revision: 2, frame: { type: 'output', sequence: 1, data: 'duplicate' } } })
    h.set({ ...snapshot, info: { ...info, title: 'Development' } })
    h.speak(zh)
    await waitFor(() => { expect(textareaOf(terminal).getAttribute('aria-label')).toBe(zh.kind) })
    expect(fake.terminals).toHaveLength(1)
    expect(terminal.write).toHaveBeenCalledTimes(2)
    h.view.unmount()
    expect(terminal.dispose).toHaveBeenCalledOnce()
    expect(terminal.disposeInput).toHaveBeenCalledTimes(2)
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('marks emulator input as typed only shortly after a person gesture, never for focus reports or scrolling', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const h = mountTab(running)
    const terminal = await h.screenOf()
    const textarea = textareaOf(terminal)
    terminal.emitData('\x1b[?1;2c')
    expect(h.model.write).toHaveBeenLastCalledWith('\x1b[?1;2c', false)
    fireEvent.keyDown(textarea, { key: 'l' })
    now.mockReturnValue(1100)
    terminal.emitData('l')
    expect(h.model.write).toHaveBeenLastCalledWith('l', true)
    now.mockReturnValue(1400)
    terminal.emitData('\x1b[I')
    expect(h.model.write).toHaveBeenLastCalledWith('\x1b[I', false)
    fireEvent.paste(textarea)
    terminal.emitData('pasted')
    expect(h.model.write).toHaveBeenLastCalledWith('pasted', true)
    now.mockReturnValue(2000)
    fireEvent.mouseDown(textarea)
    terminal.emitData('\x1b[I')
    expect(h.model.write).toHaveBeenLastCalledWith('\x1b[I', false)
    terminal.emitData('\x1b[O')
    expect(h.model.write).toHaveBeenLastCalledWith('\x1b[O', false)
    terminal.emitData('\x1b[<0;3;4M')
    expect(h.model.write).toHaveBeenLastCalledWith('\x1b[<0;3;4M', true)
    now.mockReturnValue(3000)
    fireEvent.wheel(textarea)
    terminal.emitData('\x1b[B')
    expect(h.model.write).toHaveBeenLastCalledWith('\x1b[B', false)
    h.view.unmount()
    now.mockReturnValue(1450)
    fireEvent.keyDown(textarea, { key: 'x' })
  })

  it('delivers IME text the emulator drops, as iOS Chinese input methods report the commit', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    // xterm.js leaves this commit to its deferred helper-textarea diff: the keydown reports the composition key, and
    // the text only reaches the textarea afterwards.
    fireEvent.keyDown(textareaOf(terminal), { key: ' ', code: 'Space', keyCode: 229 })
    imeInsert(textareaOf(terminal))
    expect(h.model.write).not.toHaveBeenCalled()
    await flushTimers()
    expect(h.model.write).toHaveBeenCalledExactlyOnceWith(' ', true)
    h.view.unmount()
  })

  it('keeps a commit the emulator sends during the input event, without a preceding keydown', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    // An emoji picker or a predictive-bar word commits this way: no keydown, and xterm sends it.
    terminal.synchronousInput = ' '
    imeInsert(textareaOf(terminal))
    await flushTimers()
    expect(h.model.write).toHaveBeenCalledExactlyOnceWith(' ', false)
    h.view.unmount()
  })

  it('keeps the emulator delivery when its deferred diff wins the race', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    fireEvent.keyDown(textareaOf(terminal), { key: ' ', code: 'Space', keyCode: 229 })
    imeInsert(textareaOf(terminal))
    terminal.emitData(' ')
    await flushTimers()
    expect(h.model.write).toHaveBeenCalledExactlyOnceWith(' ', true)
    h.view.unmount()
  })

  it('does not let unrelated deliveries hide a commit the emulator dropped', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    fireEvent.keyDown(textareaOf(terminal), { key: ' ', code: 'Space', keyCode: 229 })
    imeInsert(textareaOf(terminal))
    // A terminal-protocol reply travels through the same data event while the commit is undecided.
    terminal.emitData('\x1b[I')
    await flushTimers()
    expect(h.model.write.mock.calls.filter(([data]) => data === ' ')).toEqual([[' ', true]])
    h.view.unmount()
  })

  it('delivers back-to-back commits that the emulator drops', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    fireEvent.keyDown(textareaOf(terminal), { key: ' ', code: 'Space', keyCode: 229 })
    imeInsert(textareaOf(terminal), { data: ' ' })
    imeInsert(textareaOf(terminal), { data: '，' })
    await flushTimers()
    expect(h.model.write.mock.calls).toEqual([[' ', true], ['，', true]])
    h.view.unmount()
  })

  it('never repeats a character the emulator already sent for the same keystroke', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    // A physical keyboard sends the character on keypress and still inserts it into the textarea.
    fireEvent.keyDown(textareaOf(terminal), { key: ' ', code: 'Space', keyCode: 32 })
    terminal.emitData(' ')
    imeInsert(textareaOf(terminal), { data: ' ' })
    await flushTimers()
    expect(h.model.write).toHaveBeenCalledExactlyOnceWith(' ', true)
    h.view.unmount()
  })

  it('stops considering a commit once its keystroke ends', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    fireEvent.keyDown(textareaOf(terminal), { key: ' ', code: 'Space', keyCode: 229 })
    fireEvent.keyUp(textareaOf(terminal), { key: ' ', code: 'Space', keyCode: 229 })
    // xterm delivers such an insertion itself once its own keystroke gate has cleared.
    imeInsert(textareaOf(terminal), { data: ' ' })
    await flushTimers()
    expect(h.model.write).not.toHaveBeenCalled()
    h.view.unmount()
  })

  it('ignores an insertion that no composition key preceded', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    imeInsert(textareaOf(terminal), { data: 'a' })
    await flushTimers()
    expect(h.model.write).not.toHaveBeenCalled()
    h.view.unmount()
  })

  it('leaves composing, empty and non-text input events to the emulator', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    imeInsert(textareaOf(terminal), { data: 'n', isComposing: true })
    imeInsert(textareaOf(terminal), { data: '你', inputType: 'insertCompositionText' })
    imeInsert(textareaOf(terminal), { data: '' })
    imeInsert(textareaOf(terminal), { data: null })
    imeInsert(textareaOf(terminal), { data: '', inputType: 'deleteContentBackward' })
    await flushTimers()
    expect(h.model.write).not.toHaveBeenCalled()
    h.view.unmount()
  })

  it('drops a pending IME commit when the screen unmounts first', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    imeInsert(textareaOf(terminal))
    h.view.unmount()
    await flushTimers()
    expect(h.model.write).not.toHaveBeenCalled()
  })

  it('updates screen, cursor and selection colors without replacing the terminal or clearing output', async () => {
    const colors = Object.assign(document.createElement('div').style, lightColors)
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => colors)
    const h = mountTab(running)
    const terminal = await h.screenOf()
    expect(terminal.options.theme).toMatchObject({
      background: colors.backgroundColor, foreground: colors.color, cursor: colors.color, selectionForeground: colors.backgroundColor,
    })
    const appliedTheme = terminal.options.theme
    h.changeTheme()
    expect(terminal.options.theme).toBe(appliedTheme)
    Object.assign(colors, darkColors)
    h.changeTheme()
    expect(terminal.options.theme).toEqual({
      background: darkColors.backgroundColor, foreground: darkColors.color, cursor: darkColors.color,
      cursorAccent: darkColors.backgroundColor,
      selectionBackground: darkColors.color, selectionForeground: darkColors.backgroundColor, selectionInactiveBackground: darkColors.color,
    })
    expect(fake.terminals).toEqual([terminal])
    expect(terminal.reset).not.toHaveBeenCalled()
    expect(terminal.dispose).not.toHaveBeenCalled()
    expect(h.model.mount).toHaveBeenCalledOnce()
    expect(h.model.unmounted).not.toHaveBeenCalled()
  })

  it('applies the terminal font list and size and refits without replacing the terminal', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    expect(terminal.options.fontFamily).toBe(BUILT_IN_FONT_STACK)
    h.model.resize.mockClear()
    h.changeTheme({ fontFamilies: { text: '"Inter"', code: '' } })
    expect(h.model.resize).not.toHaveBeenCalled()
    fake.dimensions = { cols: 100, rows: 30 }
    h.changeLook({ codeFontFamily: '"MesloLGS NF"' })
    expect(terminal.options.fontFamily).toBe(`"MesloLGS NF", ${BUILT_IN_FONT_STACK}`)
    expect(h.model.resize).toHaveBeenCalledWith(100, 30)
    h.model.resize.mockClear()
    // A screen out of sight is not fitted: its element has no size worth measuring.
    h.show(false)
    h.changeLook({ codeFontFamily: '' })
    expect(terminal.options.fontFamily).toBe(BUILT_IN_FONT_STACK)
    expect(h.model.resize).not.toHaveBeenCalled()
    h.show(true)
    expect(terminal.options.fontSize).toBe(12)
    fake.dimensions = { cols: 90, rows: 25 }
    h.changeLook({ codeFontSize: 16 })
    expect(terminal.options.fontSize).toBe(16)
    expect(h.model.resize).toHaveBeenCalledWith(90, 25)
    expect(fake.terminals).toEqual([terminal])
    expect(terminal.dispose).not.toHaveBeenCalled()
  })

  it('reads the current theme when the emulator renders, and releases the cursor listener on unmounting', async () => {
    const colors = Object.assign(document.createElement('div').style, lightColors)
    const cursor = document.createElement('span')
    cursor.className = 'xterm-cursor'
    cursor.style.backgroundColor = 'black'
    cursor.style.color = 'cyan'
    const readStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation(element => element === cursor ? readStyle(element) : colors)
    const h = mountTab(running)
    const terminal = await h.screenOf()
    const screen = textareaOf(terminal).parentElement
    if (screen === null) throw new Error('The emulator has no screen element')
    screen.append(cursor)
    const appliedTheme = terminal.options.theme
    terminal.renderFrame?.()
    expect(screen.style.getPropertyValue('--terminal-cursor')).toBe('#ffffff')
    expect(screen.style.getPropertyValue('--terminal-cursor-accent')).toBe('#000000')
    expect(terminal.options.theme).toBe(appliedTheme)
    Object.assign(colors, darkColors)
    h.changeTheme()
    terminal.renderFrame?.()
    expect(screen.style.getPropertyValue('--terminal-cursor')).toBe(darkColors.color)
    expect(fake.terminals).toEqual([terminal])
    h.view.unmount()
    expect(terminal.disposeRender).toHaveBeenCalledOnce()
    expect(terminal.renderFrame).toBeUndefined()
  })

  it('fits only visible writable terminals with measurable dimensions and clamps the host limits', async () => {
    const h = mountTab(running)
    const terminal = await h.screenOf()
    expect(h.model.resize).toHaveBeenCalledWith(120, 40)
    h.model.resize.mockClear()
    fake.dimensions = { cols: 500, rows: 300 }
    measure?.()
    expect(h.model.resize).toHaveBeenCalledWith(200, 100)
    h.model.resize.mockClear()
    h.show(false)
    measure?.()
    h.set({ ...running, writable: false })
    expect(terminal.resize).toHaveBeenLastCalledWith(80, 24)
    measure?.()
    expect(h.model.resize).not.toHaveBeenCalled()
    h.set(running)
    boxWidth = 0
    measure?.()
    boxWidth = 800
    boxHeight = 0
    measure?.()
    expect(h.model.resize).not.toHaveBeenCalled()
    boxHeight = 600
    fake.dimensions = undefined
    measure?.()
    h.set({ ...running, environment: undefined })
    fake.dimensions = { cols: 40, rows: 20 }
    measure?.()
    expect(h.model.resize).not.toHaveBeenCalled()
    h.set(running)
    for (const dimensions of [{ cols: 1, rows: 20 }, { cols: 40, rows: 0 }]) {
      fake.dimensions = dimensions
      measure?.()
    }
    expect(h.model.resize).not.toHaveBeenCalled()
  })
})

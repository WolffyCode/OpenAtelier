// @vitest-environment jsdom
/** A tree's drag over the other cards: which take it, what they say, and what becomes of it. */
import type { ReferenceChatChoice } from '@deepseek-ai/dsh-client-ui-reference/client'
import { CHAT_KIND } from '@openatelier/component-chat/contract'
import { EDITOR_KIND } from '@openatelier/component-editor/client/contract'
import { TERMINAL_KIND, type TerminalService } from '@openatelier/component-terminal/client/contract'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { CardDrops, type CardDropPorts } from '../src/client/card-drops.ts'
import { TreeDrag } from '../src/client/dragging.ts'
import { dictionaries, type FilesLocaleKey } from '../src/client/locales.ts'
import { TreeCanvas } from './support/fake-canvas.client.ts'

const { zh } = dictionaries
const t = (key: FilesLocaleKey, params: Readonly<Record<string, string>> = {}): string => (
  zh[key].replace(/\{(\w+)\}/gu, (_all, name: string) => params[name] ?? '')
)
const FILE = { path: '/w/a b.ts', name: 'a b.ts', isFolder: false }
const NESTED = { path: '/w/a b.spec.ts', name: 'a b.spec.ts', isFolder: false }
const FOLDER = { path: '/w/src', name: 'src', isFolder: true }

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren() })

function setup() {
  const canvas = Object.assign(new TreeCanvas(), { lightDrop: vi.fn<CardDropPorts['canvas']['lightDrop']>() })
  const drag = new TreeDrag()
  const openIn = vi.fn<CardDropPorts['trees']['openIn']>(() => Promise.resolve())
  const insertPaths = vi.fn<TerminalService['insertPaths']>(() => Promise.resolve('inserted'))
  const add = vi.fn<ReferenceChatChoice['add']>(() => Promise.resolve())
  const chats: ReferenceChatChoice[] = []
  const refuse = vi.fn()
  const drops = new CardDrops({
    canvas, drag, trees: { openIn },
    chooser: () => ({ choices: (_origin, _signal, _file, id) => Promise.resolve(chats.filter(chat => chat.id === id)) }),
    terminals: () => ({ insertPaths }), refuse, t,
  })
  onTestFinished(drops.follow(window))
  /** A card with one tab, drawn. */
  const card = (kind: string, state: unknown = {}) => {
    const cardId = canvas.addCard()
    const tabId = canvas.addTab(cardId, { kind, state })
    const body = document.createElement('div')
    body.dataset.oaCard = cardId
    document.body.append(body)
    return { tabId, cardId, body }
  }
  /** What the page is told of a drag over an element. @returns whether somebody took it before the element heard. */
  const send = (type: 'dragover' | 'drop', body: HTMLElement, types: readonly string[] = [], paths: readonly string[] = []): boolean => {
    const heard = vi.fn()
    body.addEventListener(type, heard, { once: true })
    const event = new MouseEvent(type, { bubbles: true, cancelable: true })
    const items = paths.map(path => ({ kind: 'file', getAsFile: () => new File([], path), webkitGetAsEntry: () => null }))
    Object.defineProperty(event, 'dataTransfer', { value: { types, dropEffect: 'none', items } })
    body.dispatchEvent(event)
    return heard.mock.calls.length === 0 && event.defaultPrevented
  }
  return { canvas, drag, openIn, insertPaths, add, chats, refuse, card, send }
}

it('opens files in a card of files, and lets go of the light', async () => {
  const { canvas, drag, openIn, card, send } = setup()
  const { cardId, body } = card(EDITOR_KIND)
  drag.start({ root: '/w', items: [FILE, NESTED] }, false, [FILE])
  expect(send('dragover', body)).toBe(true)
  expect(canvas.lightDrop).toHaveBeenLastCalledWith({ cardId, label: '在这张卡里打开 a b.ts' })
  expect(send('drop', body)).toBe(true)
  await vi.waitFor(() => { expect(openIn).toHaveBeenCalledExactlyOnceWith(cardId, [FILE.path], expect.any(DOMRect)) })
  expect(canvas.lightDrop).toHaveBeenLastCalledWith(undefined)
  expect(drag.current).toBeUndefined()
})

it('leaves alone a folder over files, a tree, and what other programs drag', () => {
  const { canvas, drag, card, send } = setup()
  const files = card(EDITOR_KIND)
  expect(send('dragover', files.body, ['Files'])).toBe(false)
  drag.start({ root: '/w', items: [FILE, FOLDER] }, true)
  expect(send('dragover', files.body, ['Files'])).toBe(false)
  expect(send('dragover', card('openatelier.files').body, ['Files'])).toBe(false)
  // Once it has left the window, what comes back may be anybody's.
  drag.leave()
  expect(send('dragover', card(TERMINAL_KIND).body, ['Files'])).toBe(false)
  expect(canvas.lightDrop).not.toHaveBeenCalled()
})

it('adds to the conversation it is let go on, and says why one does not take it', async () => {
  const { drag, add, chats, refuse, card, send } = setup()
  const { tabId, body } = card(CHAT_KIND)
  chats.push({ id: 'another', label: '别的', add: vi.fn() }, { id: tabId, label: '对话', add })
  drag.start({ root: '/w', items: [FILE, FOLDER] }, true)
  send('drop', body, ['Files'])
  await vi.waitFor(() => { expect(add).toHaveBeenCalledOnce() })
  expect(add.mock.calls[0]?.[0].map(reference => reference.label)).toEqual(['a b.ts', 'src/'])
  chats[1] = { id: tabId, label: '对话', add, disabled: true, disabledReason: '不在线' }
  drag.start({ root: '/w', items: [FILE] }, true)
  send('drop', body, ['Files'])
  await vi.waitFor(() => { expect(refuse).toHaveBeenLastCalledWith('不在线') })
  add.mockRejectedValueOnce(new Error('gone'))
  chats[1] = { id: tabId, label: '对话', add }
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  drag.start({ root: '/w', items: [FILE] }, true)
  send('drop', body, ['Files'])
  await vi.waitFor(() => { expect(refuse).toHaveBeenLastCalledWith(zh['drop.notTaken']) })
})

it('writes the path in the terminal and goes there, or says why it was not written', async () => {
  const { canvas, drag, insertPaths, refuse, card, send } = setup()
  const { tabId, body } = card(TERMINAL_KIND, { terminalId: 'terminal-1', place: 'directory:/w' })
  drag.start({ root: '/w', items: [FILE] }, false)
  send('drop', body)
  await vi.waitFor(() => { expect(canvas.reveal).toHaveBeenCalledWith(tabId, { userInitiated: true, focus: true }) })
  expect(insertPaths).toHaveBeenCalledExactlyOnceWith('terminal-1', [FILE.path])
  for (const [outcome, words] of [['not-at-prompt', 'drop.terminalBusy'], ['unwritable-path', 'drop.unwritable']] as const) {
    insertPaths.mockResolvedValueOnce(outcome)
    drag.start({ root: '/w', items: [FILE] }, false)
    send('drop', body)
    await vi.waitFor(() => { expect(refuse).toHaveBeenLastCalledWith(zh[words]) })
  }
  expect(canvas.reveal).toHaveBeenCalledOnce()
})

it.each([TERMINAL_KIND, EDITOR_KIND])('matches native paths again after leaving the page over %s', (kind) => {
  const { card, send, drag, openIn, insertPaths } = setup()
  vi.stubGlobal('__DSH_HOST_PATHS__', { pathFor: (file: File) => file.name })
  const { body } = card(kind, { terminalId: 'term' })
  const leave = (): void => {
    drag.start({ root: '/w', items: [FILE, NESTED] }, true, [FILE])
    drag.leave()
    drag.enter()
  }
  leave()
  expect(send('drop', body, ['Files'], ['/other/a b.ts'])).toBe(false)
  expect(openIn).not.toHaveBeenCalled()
  expect(insertPaths).not.toHaveBeenCalled()
  leave()
  expect(send('drop', body, ['Files'], [NESTED.path, FILE.path])).toBe(true)
  expect((kind === TERMINAL_KIND ? insertPaths : openIn).mock.calls[0]?.[1]).toEqual([FILE.path])
})

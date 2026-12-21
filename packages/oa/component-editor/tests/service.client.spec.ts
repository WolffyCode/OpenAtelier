import { brandString } from '@deepseek-ai/dsh-brand'
import type { CardId, ComponentId } from '@openatelier/canvas/client/contract'
import { describe, expect, it, vi } from 'vitest'
import { addressOf } from '../src/client/sessions.ts'
import { setup } from './support/fakes.client.ts'

const README = '/work/readme.md'
const MAIN = '/work/src/main.ts'

describe('opening a file', () => {
  it('makes a new card beside the focused one while no card has a file', async () => {
    const { canvas, editor } = setup()
    const tree = canvas.addCard()
    canvas.select(canvas.addTab(tree, { kind: 'openatelier.files', state: {} }))
    const opened = await editor.open({ path: README })
    expect(opened.status).toBe('opened')
    expect(canvas.createCard).toHaveBeenCalledExactlyOnceWith({
      first: { kind: 'openatelier.editor', mode: 'state', state: { path: README } }, near: tree, userInitiated: true,
    })
  })

  it('puts the files that follow in the same card, as new tabs', async () => {
    const { canvas, editor } = setup()
    const first = await editor.open({ path: README })
    const second = await editor.open({ path: MAIN })
    if (first.status === 'rejected' || second.status === 'rejected') throw new Error('Both open')
    expect(second.cardId).toBe(first.cardId)
    expect(second.tabId).not.toBe(first.tabId)
    expect(canvas.createCard).toHaveBeenCalledOnce()
  })

  it('goes to the card with files used last, whichever of its tabs was used', async () => {
    const { canvas, editor } = setup()
    const left = canvas.addCard()
    canvas.addFile(left, README)
    const note = canvas.addTab(left, { kind: 'openatelier.test-note', state: {} })
    const right = canvas.addCard()
    canvas.select(canvas.addFile(right, MAIN))
    canvas.select(note)
    // A card without files does not count, however lately it was used.
    canvas.select(canvas.addTab(canvas.addCard(), { kind: 'openatelier.files', state: {} }))
    await expect(editor.open({ path: '/work/a.txt' })).resolves.toMatchObject({ status: 'opened', cardId: left })
  })

  it('takes the topmost card with files while none was used since the window opened, and never a closed one', async () => {
    const { canvas, editor } = setup()
    const bottom = canvas.addCard()
    canvas.addFile(bottom, README)
    const middle = canvas.addCard()
    canvas.addFile(middle, MAIN)
    const top = canvas.addCard()
    canvas.addFile(top, '/work/closed.txt')
    canvas.closeCard(top)
    await expect(editor.open({ path: '/work/a.txt' })).resolves.toMatchObject({ cardId: middle })
  })

  it('goes to the card it is given', async () => {
    const { canvas, editor } = setup()
    canvas.select(canvas.addFile(canvas.addCard(), README))
    const other = canvas.addCard()
    await expect(editor.open({ path: MAIN, cardId: other })).resolves.toMatchObject({ status: 'opened', cardId: other })
  })

  it('brings a file already open forward instead of opening it twice, whatever card is asked for', async () => {
    const { canvas, editor } = setup()
    const card = canvas.addCard()
    const tab = canvas.addFile(card, README)
    canvas.addFile(card, MAIN)
    const other = canvas.addCard()
    for (const options of [{ path: README }, { path: README, cardId: other }]) {
      await expect(editor.open(options)).resolves.toEqual({ status: 'revealed', tabId: tab, cardId: card })
    }
    expect(canvas.reveal).toHaveBeenCalledWith(tab, { focus: true, userInitiated: true })
    expect(canvas.addComponent).not.toHaveBeenCalled()
  })

  it.each(['/work//readme.md', '/work/./readme.md', '/work/src/../readme.md', '//work/readme.md/'])('knows %s for a file already open', async (path) => {
    const { canvas, editor } = setup()
    const opened = await editor.open({ path: README })
    await expect(editor.open({ path })).resolves.toEqual({ ...opened, status: 'revealed' })
    expect(canvas.components.getSnapshot()).toHaveLength(1)
  })

  it('keeps the settled path of a file first opened by another spelling', async () => {
    const { editor } = setup()
    const opened = await editor.open({ path: '/work/src//../readme.md' })
    if (opened.status === 'rejected') throw new Error('It opens')
    expect(editor.getSnapshot(opened.tabId)?.path).toBe(README)
    await expect(editor.open({ path: README })).resolves.toMatchObject({ status: 'revealed' })
  })

  it('opens one tab for a file clicked twice in a row', async () => {
    const { canvas, editor } = setup()
    const [first, second] = await Promise.all([editor.open({ path: README }), editor.open({ path: README })])
    expect(first).toMatchObject({ status: 'opened' })
    expect(second).toEqual({ ...first, status: 'revealed' })
    expect(canvas.components.getSnapshot()).toHaveLength(1)
  })

  it('goes to the line, again when it is asked for again, and stays put without one', async () => {
    const { editor, sessions } = setup()
    const opened = await editor.open({ path: MAIN, line: 12 })
    if (opened.status === 'rejected') throw new Error('It opens')
    const navigation = sessions.get(opened.tabId)!.navigation
    expect(navigation.getSnapshot()).toEqual({ line: 12, revision: 1 })
    await editor.open({ path: MAIN, line: 12 })
    expect(navigation.getSnapshot()).toEqual({ line: 12, revision: 2 })
    await editor.open({ path: MAIN })
    expect(navigation.getSnapshot()).toEqual({ line: 12, revision: 2 })
  })

  it('refuses a path that is not absolute, a line that is none, and a card that is not there, and opens nothing', async () => {
    const { canvas, editor } = setup()
    for (const path of ['', 'readme.md', './readme.md', '~/readme.md']) {
      await expect(editor.open({ path })).resolves.toEqual({ status: 'rejected', reason: 'relative-path' })
    }
    for (const line of [0, -1, 1.5, Number.NaN]) {
      await expect(editor.open({ path: README, line })).resolves.toEqual({ status: 'rejected', reason: 'invalid-line' })
    }
    await expect(editor.open({ path: README, cardId: brandString<CardId>('gone') }))
      .resolves.toEqual({ status: 'rejected', reason: 'no-card' })
    expect(canvas.components.getSnapshot()).toEqual([])
  })

  it('goes on after an opening the canvas failed at', async () => {
    const { canvas, editor } = setup()
    canvas.createCard.mockRejectedValueOnce(new Error('The Host is away'))
    await expect(editor.open({ path: README })).rejects.toThrow('The Host is away')
    await expect(editor.open({ path: README })).resolves.toMatchObject({ status: 'opened' })
  })

  it.each(['C:\\work\\a.txt', 'C:/work/a.txt', '\\\\server\\share\\a.txt'])('takes the absolute path %s', async (path) => {
    await expect(setup().editor.open({ path })).resolves.toMatchObject({ status: 'opened' })
  })
})

describe('a file tab\'s snapshot', () => {
  it('names the file and says how it stands: loading, there, gone, back', async () => {
    const { editor, resources } = setup()
    const opened = await editor.open({ path: README })
    if (opened.status === 'rejected') throw new Error('It opens')
    const { tabId } = opened
    const facts = { tabId, path: README, title: 'readme.md', type: 'markdown' }
    const heard = vi.fn()
    const stop = editor.subscribe(tabId, heard)
    expect(editor.getSnapshot(tabId)).toEqual({ ...facts, status: 'loading' })
    resources.found(README)
    expect(editor.getSnapshot(tabId)).toEqual({ ...facts, status: 'ready' })
    // A new version of the file is no change of what the snapshot says.
    resources.found(README, 'v2')
    expect(heard).toHaveBeenCalledTimes(1)
    resources.failed(README, 'workspace-file/not-found')
    expect(editor.getSnapshot(tabId)).toMatchObject({ status: 'failed', failure: { reason: 'missing' } })
    resources.found(README, 'v3')
    expect(editor.getSnapshot(tabId)).toEqual({ ...facts, status: 'ready' })
    expect(heard).toHaveBeenCalledTimes(3)
    stop()
    resources.failed(README, 'workspace-file/not-found')
    expect(heard).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['workspace-file/not-found', 'missing'], ['workspace-file/not-regular-file', 'not-a-file'], ['gateway/internal', 'unavailable'],
  ])('tells %s as %s', async (code, reason) => {
    const { editor, resources } = setup()
    resources.failed(README, code)
    const opened = await editor.open({ path: README })
    if (opened.status === 'rejected') throw new Error('It opens')
    expect(editor.getSnapshot(opened.tabId)?.failure?.reason).toBe(reason)
  })

  it('is told of a tab that comes and goes, and is not there for any other', () => {
    const { canvas, editor } = setup()
    const card = canvas.addCard()
    const coming = brandString<ComponentId>('tab-2')
    const heard = vi.fn()
    editor.subscribe(coming, heard)
    expect(canvas.addFile(card, README)).toBe(coming)
    expect(heard).toHaveBeenCalledTimes(1)
    canvas.removeTab(coming)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(editor.getSnapshot(coming)).toBeUndefined()
    const note = canvas.addTab(card, { kind: 'openatelier.test-note', state: { path: README } })
    expect(editor.getSnapshot(note)).toBeUndefined()
  })
})

describe('the current file', () => {
  it('is the one the card used last shows, and follows the reader', () => {
    const { canvas, editor } = setup()
    const paths: (string | undefined)[] = []
    const stop = editor.current.subscribe(() => { paths.push(editor.current.getSnapshot()?.path) })
    expect(editor.current.getSnapshot()).toBeUndefined()
    const card = canvas.addCard()
    const readme = canvas.addFile(card, README)
    const main = canvas.addFile(card, MAIN)
    canvas.select(readme)
    const other = canvas.addFile(canvas.addCard(), '/work/other.txt')
    canvas.select(other)
    canvas.select(main)
    canvas.removeTab(main)
    expect(paths.at(-1)).toBe(README)
    expect(paths).toEqual(expect.arrayContaining([README, MAIN, '/work/other.txt']))
    // The same file is not told twice in a row.
    expect(paths.every((path, index) => path !== paths[index - 1])).toBe(true)
    stop()
  })

  it('stays while the focus goes to a card without files', () => {
    const { canvas, editor } = setup()
    canvas.select(canvas.addFile(canvas.addCard(), README))
    canvas.select(canvas.addTab(canvas.addCard(), { kind: 'openatelier.files', state: {} }))
    expect(editor.current.getSnapshot()?.path).toBe(README)
  })
})

describe('a file tab\'s model', () => {
  it('watches its file until the tab is gone, and ends the lifetime the preview keeps its place by', () => {
    const { canvas, resources, sessions } = setup()
    const tab = canvas.addFile(canvas.addCard(), README)
    const session = sessions.get(tab)!
    expect(session.address).toBe('dsh-resource://file/session/directory:~//work/readme.md')
    expect(resources.followers.get(addressOf(README))).toBe(1)
    canvas.removeTab(tab)
    expect(resources.followers.get(addressOf(README))).toBe(0)
    expect(session.signal.aborted).toBe(true)
  })
})

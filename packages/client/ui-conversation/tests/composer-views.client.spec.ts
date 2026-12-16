// @vitest-environment jsdom
/** One Session shown in several composers (OpenAtelier K12): one draft, an editor, caret and undo history per composer. */
import { Context } from '@deepseek-ai/cordis'
import { $createParagraphNode, $createTextNode, $getRoot, $getSelection, UNDO_COMMAND } from 'lexical'
import { expect, it, onTestFinished } from 'vitest'
import type { ComposerView } from '../src/client/contract/draft-editor.ts'
import type { SubmitOutcome } from '../src/client/contract/input.ts'
import { SessionInputShell } from '../src/client/input/facade.ts'

// jsdom has no layout: Lexical scrolls a caret it writes into view through the range's rectangle.
Range.prototype.getBoundingClientRect = () => new DOMRect()

function makeShell(): SessionInputShell {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const shell = new SessionInputShell({
    actx: ctx,
    defaultSink: () => Promise.resolve<SubmitOutcome>({ kind: 'success' }),
    commandAttachments: {
      serialize: () => Promise.resolve([]),
      release: () => {},
      unsupportedNotice: token => token,
    },
  })
  onTestFinished(() => { shell.dispose() })
  shell.refreshLexiconSubscription()
  return shell
}

/** Put a composer's editor on the page, as its contenteditable binds it. */
function mount(view: ComposerView): HTMLElement {
  const root = document.createElement('div')
  root.contentEditable = 'true'
  root.tabIndex = 0
  document.body.append(root)
  onTestFinished(() => { root.remove() })
  view.editor.setRootElement(root)
  return root
}

/** The user typing in one composer: the keyboard goes into it, then the text lands at its end. */
function typeIn(view: ComposerView, root: HTMLElement, text: string): void {
  root.focus()
  view.editor.update(() => {
    const paragraph = $getRoot().getFirstChild() ?? $createParagraphNode()
    if (paragraph.getParent() === null) $getRoot().append(paragraph)
    paragraph.selectEnd().insertNodes([$createTextNode(text)])
  }, { discrete: true })
}

const textOf = (view: ComposerView): string => view.editor.getEditorState().read(() => $getRoot().getTextContent())

it('shows what one composer types in the other, and leaves the other composer without a caret', () => {
  const shell = makeShell()
  const left = shell.attachView('card-a')
  const right = shell.attachView('card-b')
  const leftRoot = mount(left)
  mount(right)
  typeIn(left, leftRoot, 'hello')
  expect(textOf(right)).toBe('hello')
  expect(shell.state.getSnapshot().draft).toBe('hello')
  expect(right.editor.getEditorState().read(() => $getSelection())).toBeNull()
  expect(document.activeElement).toBe(leftRoot)
})

it('types on where the keyboard goes: either composer writes the one draft', () => {
  const shell = makeShell()
  const left = shell.attachView('card-a')
  const right = shell.attachView('card-b')
  const leftRoot = mount(left)
  const rightRoot = mount(right)
  typeIn(left, leftRoot, 'ab')
  typeIn(right, rightRoot, 'cd')
  expect(textOf(left)).toBe('abcd')
  expect(textOf(right)).toBe('abcd')
  expect(shell.state.getSnapshot().draft).toBe('abcd')
})

it('says which composer holds the keyboard, so the others can say it is typed elsewhere', () => {
  const shell = makeShell()
  const left = shell.attachView('card-a')
  const right = shell.attachView('card-b')
  const leftRoot = mount(left)
  const rightRoot = mount(right)
  expect(shell.typingIn.getSnapshot()).toBeUndefined()
  leftRoot.focus()
  expect(shell.typingIn.getSnapshot()).toBe('card-a')
  rightRoot.focus()
  expect(shell.typingIn.getSnapshot()).toBe('card-b')
  rightRoot.blur()
  expect(shell.typingIn.getSnapshot()).toBeUndefined()
})

it('undoes only what was typed in this composer', () => {
  const shell = makeShell()
  const left = shell.attachView('card-a')
  const right = shell.attachView('card-b')
  const leftRoot = mount(left)
  mount(right)
  typeIn(left, leftRoot, 'mine')
  right.editor.dispatchCommand(UNDO_COMMAND, undefined)
  expect(textOf(right)).toBe('mine')
  expect(textOf(left)).toBe('mine')
})

it('keeps one editor for a composer mounted twice while it moves cards, until both mounts go', () => {
  const shell = makeShell()
  const leaving = shell.attachView('tab')
  const arriving = shell.attachView('tab')
  expect(arriving.editor).toBe(leaving.editor)
  const root = mount(leaving)
  leaving.detach()
  // A key typed into the mount still on the page is the composer's: it is the draft.
  typeIn(arriving, root, 'v')
  expect(shell.state.getSnapshot().draft).toBe('v')
  const other = shell.attachView('other')
  expect(textOf(other)).toBe('v')
  arriving.detach()
  other.detach()
  expect(textOf(shell.attachView('tab'))).toBe('v')
})

it('gives the keyboard to a named composer that is not on the page yet as soon as it attaches', () => {
  const shell = makeShell()
  shell.attachView('card-a')
  shell.focus('card-b')
  const right = shell.attachView('card-b')
  const rightRoot = mount(right)
  expect(document.activeElement).toBe(rightRoot)
  // It took the keyboard as it bound its root; the others say it is typing.
  expect(shell.typingIn.getSnapshot()).toBe('card-b')
})

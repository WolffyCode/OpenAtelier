// @vitest-environment jsdom
/**
 * A file tab's body: the preview it asks for, what the preview reads of the tab, and the words in its place while the
 * preview is not there. The preview's own drawing is DSH's and is tested with it.
 */
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SidebarRightTabInfo, UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { CanvasComponentInfo, ComponentId } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { afterEach, expect, it, vi } from 'vitest'
import { EDITOR_KIND, type EditorKind } from '../src/contract.ts'
import { zh, type EditorLocaleKey } from '../src/client/locales.ts'
import { EditorTab } from '../src/client/view/EditorTab.tsx'
import { setup } from './support/fakes.client.ts'

afterEach(cleanup)

const README = '/work/readme.md'

/** A body as the canvas draws it, with a preview that only takes note of what it reads. */
function draw({ hasPreview = true } = {}) {
  const { canvas, sessions, editor } = setup()
  const cardId = canvas.addCard()
  const tabId = canvas.addFile(cardId, README)
  const visible = new ValueSource(true)
  const close = vi.fn(async () => { await Promise.resolve(); return true })
  const still = new ValueSource(false)
  const info = (id: ComponentId): CanvasComponentInfo<EditorKind> => ({
    component: {
      id, cardId, kind: EDITOR_KIND, hostId: undefined, state: { path: README }, visible, selected: still, viewed: still, focused: still,
      focusRequest: new ValueSource({ seq: 0, taken: 0 }), signal: new AbortController().signal,
    },
    actions: { setState: vi.fn(), close, claimFocus: vi.fn(), focusTaken: vi.fn() },
  })
  const offerExcerpt = vi.fn(() => true)
  const seen: SidebarRightTabInfo[] = []
  const asked: string[] = []
  function Preview({ useTabInfo }: { readonly useTabInfo: UseSidebarRightTabInfo }): ReactNode {
    seen.push(useTabInfo())
    return <><p>preview</p><div data-code-preview=""><code>{'one\ntwo\nthree\nfour\n'}</code></div></>
  }
  const renderFactorySlot = (
    name: string, props: { readonly useTabInfo: UseSidebarRightTabInfo }, { fallback }: { readonly fallback: ReactNode },
  ): ReactNode => {
    asked.push(name)
    return hasPreview ? <Preview {...props} /> : fallback
  }
  const body = (id: ComponentId = tabId): ReactNode => (
    <EditorTab useComponentInfo={(() => info(id)) as never} renderFactorySlot={renderFactorySlot as never} sessions={sessions}
      offerExcerpt={offerExcerpt}
      t={((key: EditorLocaleKey) => zh[key]) as never} />
  )
  const view = render(body())
  return { offerExcerpt, canvas, editor, tabId, cardId, visible, close, seen, asked, body, view }
}

it('draws DSH\'s document preview for the tab\'s file', () => {
  const { asked, seen, tabId, cardId } = draw()
  expect(screen.getByText('preview')).toBeTruthy()
  expect(asked).toEqual(['document.preview'])
  expect(seen).toHaveLength(1)
  expect(seen[0]).toMatchObject({
    panel: { id: cardId, isFloating: false },
    tab: {
      id: tabId, title: 'readme.md', visible: true, contentId: 'dsh-resource://file/session/directory:~//work/readme.md',
      navigation: { params: undefined, revision: 0 },
    },
  })
})

it('tells the preview of the line asked for and of the tab going out of sight', async () => {
  const { editor, seen, visible } = draw()
  await act(async () => { await editor.open({ path: README, line: 7 }) })
  expect(seen.at(-1)?.tab.navigation).toMatchObject({ params: { line: 7 }, revision: 1 })
  act(() => { visible.set(false) })
  expect(seen.at(-1)?.tab.visible).toBe(false)
})

it('keeps the tab\'s lifetime over a body that comes back, and ends it with the tab', () => {
  const { canvas, tabId, seen, body, view } = draw()
  const { signal } = seen.at(-1)!.tab
  view.unmount()
  const again = render(body())
  expect(seen.at(-1)?.tab.signal).toBe(signal)
  expect(signal.aborted).toBe(false)
  act(() => { canvas.removeTab(tabId) })
  expect(signal.aborted).toBe(true)
  again.rerender(body())
  expect(again.container.textContent).toBe('')
})

it('closes the tab when the preview asks, and leaves opening and arranging tabs to the canvas', () => {
  const { seen, close, canvas } = draw()
  const { actions } = seen[0]!.tab
  actions.bindCommands({ refresh: () => {} })()
  actions.openResource('dsh-resource://file/session/x/y')
  actions.openTab('files')
  expect(canvas.components.getSnapshot()).toHaveLength(1)
  actions.close()
  expect(close).toHaveBeenCalledOnce()
})

it('says so when this build has no preview', () => {
  draw({ hasPreview: false })
  expect(screen.getByRole('alert').textContent).toBe(zh.unavailable)
})

it('offers the whole lines a selection touches, and those a preview tells of itself', async () => {
  const { offerExcerpt } = draw()
  const words = document.querySelector('code')?.firstChild
  if (!words) throw new Error('Expected the source')
  const select = async (from: number, to: number) => {
    const range = document.createRange()
    range.setStart(words, from)
    range.setEnd(words, to)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    await act(async () => { await new Promise(requestAnimationFrame) })
  }
  // From the middle of the second line to the start of the fourth.
  await select(5, 14)
  fireEvent.click(document.querySelector('[data-oa-excerpt]')!)
  expect(offerExcerpt).toHaveBeenLastCalledWith({ path: README, lines: '2-3', text: 'two\nthree', label: 'readme.md:2-3' }, { x: 0, y: 0 })
  await select(5, 5)
  expect(document.querySelector('[data-oa-excerpt]')).toBeNull()
  const told = { text: 'far below', firstLine: 900, lastLine: 900 }
  act(() => { words.parentElement?.dispatchEvent(new CustomEvent('dsh-source-selection', { bubbles: true, detail: told })) })
  fireEvent.contextMenu(screen.getByText('preview'))
  expect(offerExcerpt).toHaveBeenLastCalledWith({ path: README, lines: '900', text: 'far below', label: 'readme.md:900' }, { x: 0, y: 0 })
})

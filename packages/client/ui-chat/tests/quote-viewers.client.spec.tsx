// @vitest-environment jsdom
// Who draws the code, Markdown and JSON of a conversation: the file editor's order, unless the user chose.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { bindSnapshotSelector, makeTranslate, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ChatSettings, QuotedKind } from '../src/chat-settings.ts'
import {
  QuoteViewerPolicy, pickableViewers, selectQuoteDrawing, type DocumentViewers, type QuoteViewer, type QuoteViewerChoices,
} from '../src/client/quote-viewers.ts'
import { QuoteViewerRows, type QuoteViewerRowsProps } from '../src/client/settings/QuoteViewerRows.tsx'
import { en } from '../src/client/locale.ts'

afterEach(cleanup)

const viewer = (id: string, extensions: readonly string[], fragment?: 'lines' | 'document'): QuoteViewer =>
  ({ id, extensions, title: () => `Viewer ${id}`, ...fragment === undefined ? {} : { fragment } })
const installed = (...all: readonly QuoteViewer[]): DocumentViewers => ({
  all, candidates: name => all.filter(item => item.extensions.some(suffix => name.endsWith(`.${suffix}`))),
})
const CODE = viewer('code', ['ts', 'vue', 'md', 'json'], 'lines')
const MARKDOWN = viewer('markdown', ['md'], 'document')
const builtin = installed(MARKDOWN, CODE)
const usual: QuoteViewerChoices = { code: 'editor', markdown: 'editor', json: 'editor' }

describe('the viewer of a quoted text', () => {
  it('is the one the file editor opens such a file with', () => {
    expect(selectQuoteDrawing(builtin, usual, 'src/a.ts')).toEqual({ lines: 'code' })
    expect(selectQuoteDrawing(builtin, usual, 'README.md')).toEqual({ document: 'markdown', lines: 'code' })
    expect(selectQuoteDrawing(installed(), usual, 'a.ts')).toBeUndefined()
  })

  it('gives way to the next one when it shows whole files alone', () => {
    const viewers = installed(viewer('page', ['ts']), CODE)
    expect(selectQuoteDrawing(viewers, usual, 'a.ts')).toEqual({ lines: 'code' })
  })

  it('is plain text for the one kind the user wants plain', () => {
    const choices = { ...usual, json: 'plain' }
    expect(selectQuoteDrawing(builtin, choices, 'a.json')).toEqual({})
    expect(selectQuoteDrawing(builtin, choices, 'a.ts')).toEqual({ lines: 'code' })
  })

  it('is the chosen one where it knows the language, and plain text once it is gone', () => {
    const vue = viewer('vue', ['vue'], 'lines')
    const choices = { ...usual, code: 'vue', markdown: 'code' }
    const viewers = installed(MARKDOWN, CODE, vue)
    expect(selectQuoteDrawing(viewers, choices, 'a.vue')).toEqual({ lines: 'vue' })
    expect(selectQuoteDrawing(viewers, choices, 'a.ts')).toEqual({ lines: 'code' })
    expect(selectQuoteDrawing(viewers, choices, 'a.md')).toEqual({ lines: 'code' })
    expect(selectQuoteDrawing(builtin, choices, 'a.vue')).toEqual({})
  })
})

it('offers the viewers of a kind, but not the one that draws it anyway', () => {
  const extra = viewer('extra', ['ts'], 'lines')
  const ids = (viewers: DocumentViewers, kind: QuotedKind, choice = 'editor') => pickableViewers(viewers, kind, choice).map(item => item.id)
  expect(ids(builtin, 'code')).toEqual([])
  expect(ids(builtin, 'markdown')).toEqual(['code'])
  expect(ids(installed(extra, CODE), 'code')).toEqual(['code'])
  expect(ids(installed(extra, CODE), 'code', 'extra')).toEqual(['extra', 'code'])
  expect(ids(installed(extra, CODE), 'json')).toEqual([])
})

it('keeps a choice live while the Host saves it, and takes over what the Host has', () => {
  const host = stubConfigForm<ChatSettings>()
  host.publish({ status: 'ready' })
  const policy = new QuoteViewerPolicy(host.scope)
  expect(policy.choices.getSnapshot()).toEqual(usual)
  policy.choose('json', 'plain')
  policy.choose('json', 'plain')
  expect(policy.choices.getSnapshot()).toEqual({ ...usual, json: 'plain' })
  host.publish({ value: { performanceUsage: 'detailed', linkOpening: 'sidebar', codeViewer: 'extra' } })
  expect(policy.choices.getSnapshot()).toEqual({ ...usual, code: 'extra' })
  policy.dispose()
})

it('has a row for each kind; one whose viewer is gone says so', () => {
  const chooseQuoteViewer = vi.fn()
  const props: Pick<QuoteViewerRowsProps, 'useQuoteViewerChoices' | 'useDocumentViewers' | 'chooseQuoteViewer' | 't'> = {
    useQuoteViewerChoices: bindSnapshotSelector(createSnapshotStore<QuoteViewerChoices>({ ...usual, json: 'gone' })),
    useDocumentViewers: bindSnapshotSelector(createSnapshotStore(builtin)),
    chooseQuoteViewer, t: makeTranslate(en),
  }
  render(<QuoteViewerRows {...props as QuoteViewerRowsProps} />)
  expect(screen.getAllByRole('button').map(button => button.textContent))
    .toEqual(['Same as the file editor', 'Same as the file editor', 'Viewer not found, using plain text'])
  fireEvent.click(screen.getAllByRole('button')[1]!)
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Same as the file editor', 'Plain text', 'Viewer code'])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Viewer code' }))
  expect(chooseQuoteViewer).toHaveBeenCalledWith('markdown', 'code')
})

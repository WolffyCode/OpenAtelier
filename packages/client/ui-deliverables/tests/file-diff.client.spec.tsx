// @vitest-environment jsdom
/** A file's comparison: its numbered lines, its colors, and the states that stand in for them. */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceDiffHunk } from '@deepseek-ai/dsh-workspace-changes/types'
import type { ChangesDiff } from '../src/changes.ts'
import type { ChangesDiffState } from '../src/client/changes-diff.ts'
import { FileDiff, hunkRows, MAX_RENDERED_LINES, renderedHunks } from '../src/client/FileDiff.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const hunk = { oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [' a', '-b', '+B', '+c', ' d'] }
const text: Extract<ChangesDiff, { kind: 'text' }> = {
  kind: 'text', path: 'src/main.ts', display: 'src/main.ts', before: true, after: true, coarse: false, hunks: [hunk],
}

function show(state: ChangesDiffState | undefined) {
  const retry = vi.fn<() => void>()
  const view = render(<FileDiff state={state} t={makeTranslate(zh)} retry={retry} />)
  const textsOf = (selector: string) => [...view.container.querySelectorAll(selector)].map(element => element.textContent)
  return { view, retry, textsOf }
}

it('numbers lines on the side they belong to', () => {
  expect(hunkRows(hunk)).toEqual([
    { kind: 'context', old: 1, new: 1, text: 'a' },
    { kind: 'del', old: 2, new: undefined, text: 'b' },
    { kind: 'add', old: undefined, new: 2, text: 'B' },
    { kind: 'add', old: undefined, new: 3, text: 'c' },
    { kind: 'context', old: 3, new: 4, text: 'd' },
  ])
})

it('cuts the drawn hunks at the rendered-line cap', () => {
  const long = (count: number): string[] => Array.from({ length: count }, (_, at) => `+line ${at}`)
  const whole: WorkspaceDiffHunk = {
    oldStart: 1, oldLines: 0, newStart: 1, newLines: MAX_RENDERED_LINES + 2, lines: long(MAX_RENDERED_LINES + 2),
  }
  const cut = renderedHunks([whole])
  expect([cut.truncated, cut.hunks[0]?.lines.length]).toEqual([true, MAX_RENDERED_LINES])
  const small: WorkspaceDiffHunk = { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }
  expect(renderedHunks([small, small])).toEqual({ hunks: [small, small], truncated: false })
  const two = renderedHunks([{ ...whole, lines: long(MAX_RENDERED_LINES) }, small])
  expect([two.truncated, two.hunks.length]).toEqual([true, 1])
  const { textsOf } = show({ ...text, hunks: [whole] })
  expect(textsOf('[data-diff-line]')).toHaveLength(MAX_RENDERED_LINES)
  expect(textsOf('[data-diff-truncated]')).toEqual([`只显示前 ${String(MAX_RENDERED_LINES)} 行`])
})

it('colors source files it knows and keeps others plain', () => {
  const lines = ['-const before = 1', '-', '+const after = 2', '+']
  const known = show({ ...text, hunks: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines }] })
  expect(known.textsOf('[data-diff-code]')).toEqual(['const before = 1', '', 'const after = 2', ''])
  expect(known.textsOf('[data-diff-code] span[style]').length).toBeGreaterThan(2)
  known.view.unmount()
  const unknown = show({ ...text, path: 'notes.unknown' })
  expect(unknown.textsOf('[data-diff-code]')).toEqual([])
  expect(unknown.textsOf('[data-diff-line]')).toEqual(['11 a', '2-b', '2+B', '3+c', '34 d'])
})

it('writes no line numbers nobody told', () => {
  const { textsOf } = show({ ...text, hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-was', '+is'], unplaced: true }, hunk] })
  expect(textsOf('[data-diff-hunk-header]')).toEqual(['⋯', '@@ -1,3 +1,4 @@'])
  expect(textsOf('[data-diff-line]').slice(0, 2)).toEqual(['-was', '+is'])
})

it.each<[ChangesDiffState, keyof typeof zh]>([
  ['loading', 'diff.loading'], ['missing', 'diff.missing'], [{ kind: 'binary', path: 'p', display: 'p' }, 'diff.binary'],
  [{ kind: 'oversized', path: 'p', display: 'p' }, 'diff.oversized'], [{ ...text, before: false }, 'diff.created'],
  [{ ...text, after: false }, 'diff.deleted'], [{ ...text, hunks: [] }, 'diff.unchanged'], [{ ...text, coarse: true }, 'diff.coarse'],
])('says what stands in for a comparison or goes with it: %j', (state, key) => {
  expect(show(state).view.getByText(zh[key])).toBeTruthy()
})

it('reads a failed comparison again', () => {
  const { view, retry } = show('error')
  fireEvent.click(view.getByRole('button', { name: zh['presented.retry'] }))
  expect(retry).toHaveBeenCalledOnce()
})

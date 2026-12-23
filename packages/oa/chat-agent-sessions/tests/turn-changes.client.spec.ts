/** What a turn changed in files, put together from its tool calls for DSH's card and review. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FileChange } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { AgentChanges, changedFiles } from '../src/client/transcript/turn-changes.ts'

const session = brandString<SessionId>('s')
const cwd = '/work'
const patch = (body: string, head = '--- a/a.ts\n+++ b/a.ts\n') => `${head}${body}`

/** What the card and the review are told of one turn. */
function told(changes: readonly FileChange[]) {
  const known = new AgentChanges(id => id === session)
  known.record(session, 7, { turn: 3, cwd, changes })
  const summary = known.summary(session, 7)
  return { known, summary, diffs: summary?.files.map((_, index) => known.diff(session, 7, index)) }
}

it('adds up everything a turn did to a file, and names files from the directory of the conversation', () => {
  const { summary } = told([
    { path: '/work/src/b.ts', diff: patch('@@ -10,2 +10,3 @@\n same\n-old\n+new\n+more\n\\ No newline at end of file') },
    { path: '/elsewhere/z.ts', before: null, after: 'one\ntwo\n' },
    { path: 'src/b.ts', before: 'x', after: 'y' },
  ])
  expect(summary).toEqual({
    turn: 3, cwd, total: 2, added: 5, deleted: 2,
    files: [
      { path: '/elsewhere/z.ts', display: '/elsewhere/z.ts', added: 2, deleted: 0 }, { path: 'src/b.ts', display: 'src/b.ts', added: 3, deleted: 2 },
    ],
  })
})

it('gives line numbers only where the agent said them', () => {
  const { diffs } = told([
    { path: 'a.ts', diff: patch('@@ -10,2 +12,2 @@\n same\n-old\n+new') }, { path: 'a.ts', diff: patch('@@\n-x\n+y') }, { path: 'a.ts', before: 'p\nq', after: 'p\nr' },
  ])
  expect(diffs).toEqual([{ kind: 'text', path: 'a.ts', display: 'a.ts', before: true, after: true, coarse: false, hunks: [
    { oldStart: 10, oldLines: 2, newStart: 12, newLines: 2, lines: [' same', '-old', '+new'] },
    { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-x', '+y'], unplaced: true },
    { oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' p', '-q', '+r'], unplaced: true },
  ] }])
})

it('follows a file that moves, says which are new or gone, and leaves out one that came and went', () => {
  const made = patch('@@ -0,0 +1 @@\n+a', '--- /dev/null\n+++ b/n.ts\n')
  const gone = patch('@@ -1 +0,0 @@\n-a', '--- a/n.ts\n+++ /dev/null\n')
  const { diffs, summary } = told([
    { path: 'n.ts', diff: made }, { path: 'old.ts', diff: patch('@@ -1 +1 @@\n-a\n+b') }, { path: 'old.ts', movedTo: 'moved.ts', diff: '' },
    { path: 'del.ts', before: 'a', after: null },
  ])
  expect(diffs?.map(diff => diff?.kind === 'text' && [diff.path, diff.before, diff.after])).toEqual([
    ['del.ts', true, false], ['moved.ts', true, true], ['n.ts', false, true],
  ])
  expect(summary?.files.map(({ added, deleted }) => [added, deleted])).toEqual([[0, 1], [1, 1], [1, 0]])
  expect(changedFiles({ cwd, changes: [{ path: 'n.ts', diff: made }, { path: 'n.ts', diff: gone }] })).toEqual([])
})

it('knows nothing of turns it was not told, nor of a conversation that closed', () => {
  const { known } = told([{ path: 'a.ts', before: 'a', after: 'b' }])
  expect(known.owns(session)).toBe(true)
  expect([known.summary(session, 8), known.diff(session, 7, 1), known.diff(session, 8, 0)]).toEqual([undefined, undefined, undefined])
  known.forget(session)
  expect(known.summary(session, 7)).toBeUndefined()
})

it('says what no longer holds: the turn told anew, and all of a conversation that closed', () => {
  const { known } = told([{ path: 'a.ts', before: 'a', after: 'b' }])
  const heard: unknown[][] = []
  const leave = known.subscribe((...of) => { heard.push(of) })
  known.record(session, 7, { turn: 2, cwd, changes: [{ path: 'older.ts', before: 'a', after: 'b' }] })
  expect(known.summary(session, 7)?.files.map(file => file.path)).toEqual(['older.ts'])
  known.forget(session)
  leave()
  known.forget(session)
  expect(heard).toEqual([[session, 7], [session, undefined]])
})

it('keeps an empty line both sides have, also from an agent that leaves the space off', () => {
  const { diffs } = told([{ path: 'a.ts', diff: patch('@@ -1,3 +1,3 @@\n same\n\n-old\n+new\n') }])
  expect(diffs?.[0]).toMatchObject({ hunks: [{ oldLines: 3, newLines: 3, lines: [' same', ' ', '-old', '+new'] }] })
})

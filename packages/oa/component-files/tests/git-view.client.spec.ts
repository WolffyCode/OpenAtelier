/** The Git states as the rows show them, over a Host that says what it is told to. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GitStates } from '../src/client/git-view.ts'
import { dictionaries } from '../src/client/locales.ts'
import { rowLooks } from '../src/client/row-looks.ts'
import type { GitFrame } from '../src/types.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** A Host whose frames the test hands over. */
function host() {
  let tell: (frame: GitFrame) => Promise<void> = () => Promise.resolve()
  let lose: (error: Error) => Promise<void> = () => Promise.resolve()
  const followGit = vi.fn((_directory: string, signal: AbortSignal) => {
    let next = Promise.withResolvers<GitFrame>()
    signal.addEventListener('abort', () => { next.reject(new Error('stopped')) })
    const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
    tell = async (frame) => {
      const told = next
      next = Promise.withResolvers()
      next.promise.catch(() => {})
      told.resolve(frame)
      await settle()
    }
    lose = async (error) => {
      next.reject(error)
      await settle()
    }
    return (async function* () { for (;;) yield await next.promise })()
  })
  return {
    states: new GitStates(() => ({ followGit })), followGit,
    tell: (frame: GitFrame) => tell(frame), lose: (error: Error) => lose(error),
  }
}

const all = (entries: Extract<GitFrame, { type: 'all' }>['entries']): GitFrame => ({ type: 'all', entries, isCut: false })

it('gives each item its state, a folder the weightiest in it, and what is in a new or an ignored one the same', async () => {
  const { states, tell } = host()
  states.follow('/work')
  await tell(all([['src/a.ts', 'modified'], ['src/lib/b.ts', 'conflict'], ['new', 'untracked'], ['node_modules', 'ignored'], ['docs/gone.ts', 'deleted'], ['x/y.log', 'ignored']]))
  const stateOf = (path: string) => states.view.getSnapshot()?.stateOf(`/work/${path}`)
  expect(['src', 'src/lib', 'src/a.ts', 'src/c.ts', 'new', 'new/deep/x', 'node_modules/x/index.js', 'docs', 'x'].map(stateOf))
    .toEqual(['conflict', 'conflict', 'modified', undefined, 'untracked', 'untracked', 'ignored', 'modified', undefined])
  await tell({ type: 'some', paths: ['src/lib/b.ts', 'new'], entries: [['new', 'ignored']] })
  expect(['src', 'src/lib', 'new/deep/x'].map(stateOf)).toEqual(['modified', undefined, 'ignored'])
  await tell(all([['', 'untracked']]))
  expect(stateOf('src/a.ts')).toBe('untracked')
  await tell({ type: 'none' })
  expect(states.view.getSnapshot()).toBeUndefined()
})

it('keeps what it knew over another drawing of the same directory, and asks again after the connection was lost', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { states, tell, lose, followGit } = host()
  const stop = states.follow('/work')
  await tell(all([['a', 'modified']]))
  stop()
  states.follow('/work')
  expect(states.view.getSnapshot()?.stateOf('/work/a')).toBe('modified')
  await lose(new Error('lost'))
  await vi.advanceTimersByTimeAsync(3000)
  expect(followGit).toHaveBeenCalledTimes(3)
  states.follow('/other')
  expect(states.view.getSnapshot()).toBeUndefined()
})

it('tells what is ignored by the same function until that changes', async () => {
  const { states, tell } = host()
  states.follow('/work')
  const isIgnored = () => states.view.getSnapshot()?.isIgnored
  await tell(all([['dist', 'ignored'], ['a.ts', 'modified']]))
  const first = isIgnored()
  expect(['dist', 'dist/x/y.js', 'a.ts', 'distant'].map(path => first?.(`/work/${path}`))).toEqual([true, true, false, false])
  await tell({ type: 'some', paths: ['b.ts'], entries: [['b.ts', 'modified']] })
  expect(isIgnored()).toBe(first)
  await tell({ type: 'some', paths: ['x.log'], entries: [['x.log', 'ignored']] })
  expect(isIgnored()).not.toBe(first)
  expect(isIgnored()?.('/work/x.log')).toBe(true)
  states.follow('/work/dist')
  await tell(all([['', 'ignored']]))
  expect(isIgnored()?.('/work/dist/y.js')).toBe(true)
})

it('asks once for something that needs to know while nobody follows, and waits no longer than it is told to', async () => {
  const { states, tell, followGit } = host()
  const known = vi.fn()
  void states.know('/work', new AbortController().signal).then(known)
  await vi.advanceTimersByTimeAsync(10)
  expect(known).not.toHaveBeenCalled()
  await tell(all([['dist', 'ignored']]))
  expect(known).toHaveBeenCalledOnce()
  expect(states.view.getSnapshot()?.isIgnored('/work/dist')).toBe(true)
  expect(followGit.mock.lastCall?.[1].aborted).toBe(true)
  // What it knew then may have changed since.
  const leaving = new AbortController()
  const waiting = states.know('/work', leaving.signal)
  expect(followGit).toHaveBeenCalledTimes(2)
  leaving.abort()
  await waiting
  states.follow('/work')
  await tell(all([]))
  await states.know('/work', new AbortController().signal)
  expect(followGit).toHaveBeenCalledTimes(3)
})

it('says in words what a row says by its color', async () => {
  const { states, tell } = host()
  states.follow('/work')
  await tell(all([['a.ts', 'modified'], ['b.log', 'ignored'], ['back.ts', 'deleted']]))
  const { zh } = dictionaries
  const looks = rowLooks(states.view.getSnapshot(), (key, params = {}) => zh[key].replace('{target}', params.target ?? ''))
  const of = (name: string, linkTarget?: string) => looks({ path: `/work/${name}`, isDirectory: false, ...linkTarget === undefined ? {} : { linkTarget } })
  expect(of('a.ts')).toEqual({ title: '/work/a.ts\n已修改', words: '已修改', color: 'var(--oa-attention-fg)', letter: 'M' })
  expect(of('b.log')).toEqual({ title: '/work/b.log\n被 .gitignore 忽略', words: '被 .gitignore 忽略', isFaint: true })
  expect(of('back.ts', '../x')).toEqual({ title: '/work/back.ts\n链接到 ../x\n已删除' })
})

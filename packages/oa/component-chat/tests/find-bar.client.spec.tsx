// @vitest-environment jsdom
/** Finding in a conversation: every place the words stand in, going between them, the history read first, and leaving. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { FindBar } from '../src/client/find-bar.tsx'
import { findMatches } from '../src/client/find-matches.ts'
import { readWholeHistory } from '../src/client/whole-history.ts'
import { zh } from '../src/client/locales.ts'

const target = { type: 'session', session: brandString<OaSessionId>('a') } as const
const t = ((key: keyof typeof zh) => zh[key]) as never

/** jsdom has no marks to paint; the sets the browser would paint from are enough to read them. */
const highlights = new Map<string, Set<Range>>()
beforeEach(() => {
  highlights.clear()
  vi.stubGlobal('Highlight', class extends Set { priority = 0 })
  vi.stubGlobal('CSS', { highlights })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const marked = (name: string) => [...highlights.get(name) ?? []].map(String)

function page(html: string, readHistory: () => Promise<boolean> = () => Promise.resolve(true)) {
  let find = () => {}
  const release = vi.fn<() => void>()
  const registerFind = (taken: () => void) => {
    find = taken
    return release
  }
  const view = render(
    <div>
      <div data-chat-flow="" dangerouslySetInnerHTML={{ __html: html }} />
      <textarea aria-label="composer" />
      <FindBar target={target} registerFind={registerFind} readHistory={readHistory} t={t} />
    </div>,
  )
  const flow = view.container.querySelector('[data-chat-flow]')!
  const words = () => screen.getByRole<HTMLInputElement>('textbox', { name: '在这个对话里搜' })
  return {
    flow, release, unmount: view.unmount, words, press: () => { act(() => { find() }) },
    type: (text: string) => { fireEvent.change(words(), { target: { value: text } }) },
    count: () => view.container.querySelector('output')?.textContent,
  }
}

it('finds words across bold and links, whatever their case, also folded away, and not in times or hidden parts', () => {
  const root = document.createElement('div')
  root.innerHTML = '<p>Filter <b>the</b> tree</p><p>the</p><p>tree</p><div hidden="until-found">filter THE tree</div>'
    + '<div hidden>filter the tree</div><span data-clock="start">filter the tree</span>'
  expect(findMatches(root, 'filter the tree').map(String)).toEqual(['Filter the tree', 'filter THE tree'])
  expect(findMatches(root, 'the').length).toBe(3)
  expect(findMatches(root, '  ')).toEqual([])
})

it('names the right places in a block of many pieces, some of them empty', () => {
  const root = document.createElement('div')
  const line = root.appendChild(document.createElement('pre'))
  for (let index = 0; index < 300; index += 1) line.append('con', '', 'st ', document.createElement('b'), 'x')
  const matches = findMatches(root, 'const')
  expect(matches).toHaveLength(300)
  expect(new Set(matches.map(String))).toEqual(new Set(['const']))
  expect(findMatches(root, 'xc')).toHaveLength(299)
  expect(findMatches(root, 't x').map(String).at(-1)).toBe('t x')
})

it('counts and marks what it finds, goes round both ways, and says when there is nothing', async () => {
  const { press, type, count, words } = page('<p>过滤一次，再过滤</p><p>过滤</p>')
  expect(screen.queryByRole('search')).toBeNull()
  press()
  expect(document.activeElement).toBe(words())
  expect(count()).toBe('')
  type('过滤')
  expect(count()).toBe('1 / 3')
  expect([marked('oa-chat-find').length, marked('oa-chat-find-current')]).toEqual([3, ['过滤']])
  fireEvent.keyDown(words(), { key: 'Enter', shiftKey: true })
  expect(count()).toBe('3 / 3')
  fireEvent.keyDown(words(), { key: 'Enter' })
  fireEvent.click(screen.getByRole('button', { name: '下一处（↩）' }))
  expect(count()).toBe('2 / 3')
  fireEvent.keyDown(words(), { key: 'Enter', isComposing: true })
  expect(count()).toBe('2 / 3')
  type('拼音')
  await waitFor(() => { expect(count()).toBe('没有') })
  expect(marked('oa-chat-find')).toEqual([])
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '下一处（↩）' }).disabled).toBe(true)
})

it('opens what folds a match away, and stays at it when earlier turns arrive', async () => {
  const { press, type, count, flow } = page('<div hidden="until-found"><p>过滤</p></div>')
  const reveal = vi.fn<() => void>()
  flow.firstElementChild?.addEventListener('beforematch', reveal)
  press()
  type('过滤')
  expect(reveal).toHaveBeenCalledOnce()
  flow.insertAdjacentHTML('afterbegin', '<p>更早的过滤</p>')
  await waitFor(() => { expect(count()).toBe('2 / 2') })
  expect(reveal).toHaveBeenCalledOnce()
})

it('leaves room for itself above the first message, and what is read where it is', () => {
  const { flow, press, words } = page('<p>过滤</p>')
  const scroller = flow.parentElement!.insertBefore(document.createElement('div'), flow)
  scroller.append(flow)
  scroller.style.overflowY = 'auto'
  const roomOf = () => flow.hasAttribute('data-oa-chat-find-room') ? 60 : 0
  vi.spyOn(scroller, 'scrollHeight', 'get').mockReturnValue(900)
  vi.spyOn(scroller, 'clientHeight', 'get').mockReturnValue(300)
  vi.spyOn(flow as HTMLElement, 'offsetHeight', 'get').mockImplementation(() => 840 + roomOf())
  for (const [from, open] of [[200, 260], [0, 0]] as const) {
    scroller.scrollTop = from
    press()
    expect([roomOf(), scroller.scrollTop]).toEqual([60, open])
    fireEvent.keyDown(words(), { key: 'Escape' })
    expect([roomOf(), scroller.scrollTop]).toEqual([0, from])
  }
})

it('says that folded code was not searched, only while there is some', async () => {
  const block = (lines: string) => `<div data-code-block-content>${lines}</div>`
  const folded = '<pre>过滤</pre><button aria-expanded="false">还有 30 行</button><pre>末尾</pre>'
  const { press, type, flow } = page(block(folded))
  const note = () => screen.queryByText('收起的代码没有搜')
  press()
  expect(note()).toBeNull()
  type('过滤')
  expect(note()).not.toBeNull()
  // Opened, its button stands after all of it.
  flow.innerHTML = block('<pre>过滤</pre><button aria-expanded="true">收起</button>')
  await waitFor(() => { expect(note()).toBeNull() })
  flow.innerHTML = '<div data-code-closed="true"></div>'
  await waitFor(() => { expect(note()).not.toBeNull() })
  // Only covered: the text is there and was searched.
  flow.innerHTML = block('<pre>过滤</pre><button aria-expanded="false">展开全文</button>')
  await waitFor(() => { expect(note()).toBeNull() })
})

it('says so when the earlier history cannot be read', async () => {
  const { press, type, count } = page('<p>过滤</p>', () => Promise.resolve(false))
  press()
  type('没有的字')
  await waitFor(() => { expect(count()).toBe('更早的没读到') })
})

it('gives the keyboard back where it was, takes its marks away, and lets go of ⌘F', () => {
  const { press, type, words, release, unmount } = page('<p>过滤</p>')
  const composer = screen.getByRole('textbox', { name: 'composer' })
  composer.focus()
  press()
  type('过滤')
  press()
  fireEvent.keyDown(words(), { key: 'Escape' })
  expect(screen.queryByRole('search')).toBeNull()
  expect(document.activeElement).toBe(composer)
  expect([marked('oa-chat-find'), marked('oa-chat-find-current')]).toEqual([[], []])
  unmount()
  expect(release).toHaveBeenCalledOnce()
})

/** A conversation that is, after each page read, as the next step says. */
function reading(...steps: readonly (readonly [hasMore: boolean, status: 'idle' | 'loading' | 'error', openState?: 'open' | 'error'])[]) {
  let at = 0
  const loadOlder = vi.fn(async () => { at = Math.min(at + 1, steps.length - 1) })
  const getSnapshot = () => {
    const [hasMore, historyLoadStatus, openState = 'open'] = steps[at] ?? []
    return { hasMore, historyLoadStatus, openState }
  }
  const sessions = { binding: () => ({ session: { getSnapshot, loadOlder } }) }
  return { loadOlder, read: (signal = new AbortController().signal) => readWholeHistory({ sessions } as never, target, signal) }
}

it('reads the history back to its start, also past a jump that is reading, and gives up on a failure', async () => {
  expect(await reading([true, 'idle'], [true, 'idle'], [false, 'idle']).read()).toBe(true)
  expect(await reading([true, 'loading'], [true, 'loading'], [true, 'idle'], [false, 'idle']).read()).toBe(true)
  expect(await reading([true, 'idle'], [true, 'error']).read()).toBe(false)
  expect(await reading([true, 'idle'], [true, 'idle', 'error']).read()).toBe(false)
  expect(await readWholeHistory({ sessions: { binding: () => undefined } } as never, target, new AbortController().signal)).toBe(false)
})

it('reads no further page once the search is closed', async () => {
  const { loadOlder, read } = reading([true, 'idle'])
  const closing = new AbortController()
  const whole = read(closing.signal)
  await vi.waitFor(() => { expect(loadOlder).toHaveBeenCalledTimes(2) })
  closing.abort()
  expect(await whole).toBe(false)
  expect(loadOlder).toHaveBeenCalledTimes(2)
})

// @vitest-environment jsdom
/** Finding in a conversation: every place the words stand in, going between them, the history read first, and leaving. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { CodeBlock, codeToolbarLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { FindBar } from '../src/client/find-bar.tsx'
import { centerMatch, findMatches, hasPlace, type Match } from '../src/client/find-matches.ts'
import { readWholeHistory } from '../src/client/whole-history.ts'
import { zh } from '../src/client/locales.ts'

const target = { type: 'session', session: brandString<OaSessionId>('a') } as const
const t = ((key: keyof typeof zh) => zh[key]) as never
const toolbarLabels = codeToolbarLabels((key: string) => key)

/** jsdom has no marks to paint; the sets the browser would paint from are enough to read them. It lays out nothing either. */
const highlights = new Map<string, Set<Match>>()
beforeEach(() => {
  highlights.clear()
  vi.stubGlobal('Highlight', class extends Set { priority = 0 })
  vi.stubGlobal('CSS', { highlights })
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** The words a match stands for. */
function wordsOf(match: Match): string {
  const range = document.createRange()
  range.setStart(match.startContainer, match.startOffset)
  range.setEnd(match.endContainer, match.endOffset)
  return range.toString()
}
const marked = (name: string) => [...highlights.get(name) ?? []].map(wordsOf)

function page(html: string, readHistory: () => Promise<boolean> = () => Promise.resolve(true), blocks?: ReactNode) {
  let find = () => {}
  const release = vi.fn<() => void>()
  const registerFind = (taken: () => void) => {
    find = taken
    return release
  }
  const view = render(
    <div>
      <div data-chat-flow="">{blocks ?? <div dangerouslySetInnerHTML={{ __html: html }} />}</div>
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
  expect(findMatches(root, 'filter the tree').map(wordsOf)).toEqual(['Filter the tree', 'filter THE tree'])
  expect(findMatches(root, 'the').length).toBe(3)
  expect(findMatches(root, '  ')).toEqual([])
})

it('names the right places in a block of many pieces, some of them empty', () => {
  const root = document.createElement('div')
  const line = root.appendChild(document.createElement('pre'))
  for (let index = 0; index < 300; index += 1) line.append('con', '', 'st ', document.createElement('b'), 'x')
  const matches = findMatches(root, 'const')
  expect(matches).toHaveLength(300)
  expect(new Set(matches.map(wordsOf))).toEqual(new Set(['const']))
  expect(findMatches(root, 'xc')).toHaveLength(299)
  expect(findMatches(root, 't x').map(wordsOf).at(-1)).toBe('t x')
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

it('starts at the first match in sight, goes on from there while the words change, and begins again at the top', () => {
  // Each paragraph is 100 high and the reader has scrolled past two of them; the fourth is folded away.
  const { press, type, count, words, flow } = page('<p>one a</p><p>one b</p><p>one c</p><p hidden="until-found">one d</p><p>one cat</p>')
  const tops = new Map([...flow.querySelectorAll('p')].map((line, index) => [line, index * 100 - 200]))
  const boxOf = (line: Element | null | undefined) => new DOMRect(0, tops.get(line as HTMLParagraphElement) ?? 0, 10, line?.hasAttribute('hidden') ? 0 : 20)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { return boxOf(this) })
  Range.prototype.getBoundingClientRect = function () {
    const line = this.startContainer.parentElement
    return line?.hasAttribute('hidden') ? new DOMRect() : boxOf(line)
  }
  onTestFinished(() => { vi.restoreAllMocks() })
  press()
  type('one')
  expect(count()).toBe('3 / 5')
  type('one c')
  expect(count()).toBe('1 / 2')
  type('one ca')
  expect(count()).toBe('1 / 1')
  type('one')
  expect(count()).toBe('5 / 5')
  fireEvent.keyDown(words(), { key: 'Enter' })
  expect(count()).toBe('1 / 5')
  // Nothing from the reader's place on.
  type('')
  tops.forEach((_top, line) => tops.set(line, -100))
  type('one')
  expect(count()).toBe('1 / 5')
})

it('goes to the first match the history brings, and leaves the reader in place for words said later', async () => {
  const history = Promise.withResolvers<boolean>()
  const { press, type, count, flow } = page('<p>过滤</p>', () => history.promise)
  const reveal = vi.fn<() => void>()
  flow.addEventListener('beforematch', reveal)
  press()
  type('early')
  flow.insertAdjacentHTML('afterbegin', '<p>early</p>')
  await waitFor(() => { expect(count()).toBe('1 / 1') })
  expect(reveal).toHaveBeenCalledTimes(1)
  type('last')
  // The last page is drawn as the history ends, and words typed meanwhile still wait for it.
  await act(async () => { history.resolve(true) })
  type('last page')
  flow.insertAdjacentHTML('afterbegin', '<p>last page</p>')
  await waitFor(() => { expect(count()).toBe('1 / 1') })
  expect(reveal).toHaveBeenCalledTimes(2)
  type('later')
  expect(count()).toBe('没有')
  flow.insertAdjacentHTML('beforeend', '<p>later</p>')
  await waitFor(() => { expect(count()).toBe('1 / 1') })
  expect(reveal).toHaveBeenCalledTimes(2)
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

it('brings a match into sight through a part of the transcript that scrolls by itself', () => {
  const body = document.createElement('div')
  body.innerHTML = '<div style="overflow-y: auto"><div style="overflow-y: auto"><p>here</p></div></div><div></div>'
  const line = body.querySelector('p')!
  const inner = line.parentElement!
  const outer = inner.parentElement!
  // The part is 200 high and stands 800 down a transcript 600 high; the line is 1000 down the part.
  const topOfPart = () => 800 - outer.scrollTop
  const topOfLine = () => topOfPart() + 1000 - inner.scrollTop
  for (const [scroller, height, boxOf] of [
    [outer, 600, () => new DOMRect(0, 0, 100, 600)], [inner, 200, () => new DOMRect(0, topOfPart(), 100, 200)],
  ] as const) {
    vi.spyOn(scroller, 'scrollHeight', 'get').mockReturnValue(3000)
    vi.spyOn(scroller, 'clientHeight', 'get').mockReturnValue(height)
    vi.spyOn(scroller, 'offsetHeight', 'get').mockReturnValue(height)
    vi.spyOn(scroller, 'getBoundingClientRect').mockImplementation(boxOf)
  }
  const bar = body.lastElementChild!
  vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 48))
  const [match] = findMatches(line, line.textContent)
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, topOfLine(), 100, 20)
  centerMatch(match!, body, bar)
  // In the middle of the part, and that between the bar and the control over the input.
  expect([topOfLine() + 10 - topOfPart(), topOfLine() + 10]).toEqual([100, 298])
})

it('keeps places the browser does not move at every change of the document, also where the text became shorter', () => {
  const line = document.createElement('p')
  line.textContent = 'a long line'
  const [match] = findMatches(line, 'line')
  expect(match).toBeInstanceOf(StaticRange)
  line.firstChild!.textContent = 'a'
  expect(hasPlace(match!)).toBe(false)
})

it('finds words in the folded middle of code, and opens it when the reader gets there', async () => {
  const code = ['needle at the head', ...Array.from({ length: 30 }, (_, index) => `line ${String(index)}`), 'needle at the tail']
  code[15] = 'a Needle in the middle'
  const { press, type, count, words, flow } = page('', undefined,
    <CodeBlock code={`${code.join('\n')}\n`} lang="text" copyLabel="copy" copiedLabel="copied" toolbarLabels={toolbarLabels} />)
  expect(flow.textContent).not.toContain('middle')
  press()
  type('needle')
  await waitFor(() => { expect(count()).toBe('1 / 3') })
  const middle = () => flow.querySelector('[hidden="until-found"]')
  expect(middle()?.textContent).toContain('a Needle in the middle')
  fireEvent.keyDown(words(), { key: 'Enter' })
  await waitFor(() => { expect(middle()).toBeNull() })
  expect([count(), marked('oa-chat-find-current')]).toEqual(['2 / 3', ['Needle']])
  // It stays open for the reader; what is folded without the words stays off the page.
  type('nowhere')
  expect(flow.textContent).toContain('a Needle in the middle')
})

it('leaves a closed block without the words off the page, and opens it for words it has', async () => {
  const code = Array.from({ length: 30 }, (_, index) => `line ${String(index)}`).join('\n')
  const { press, type, flow } = page('', undefined,
    <CodeBlock code={`${code}\n`} lang="text" copyLabel="copy" copiedLabel="copied" toolbarLabels={toolbarLabels} startsClosed />)
  press()
  type('nowhere')
  expect(flow.textContent).not.toContain('line 3')
  // The only place there is, so the reader is there at once: the block opens, and its middle too.
  type('line 15')
  expect(flow.textContent).toContain('line 15')
  await waitFor(() => { expect(flow.querySelector('[hidden]')).toBeNull() })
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

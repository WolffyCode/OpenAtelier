// @vitest-environment jsdom
// The parts of the cards: the two panes with their keys, lines that open, and buttons that work once.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Avatar, CardFrame, CardHead, FlashButton, OnceButton, Panes, PlaceLink, Rows, type PaneGroup } from '../src/client/view/parts/index.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const words = { seeAll: 'See all', close: 'Close', all: 'All', bad: 'Failed' }
const groups: readonly PaneGroup[] = [
  { id: 'a', label: 'a.spec.ts', state: 'failed', side: '3', isOpen: true, rest: '1 more passed', items: [
    { id: 'a1', name: 'first', state: 'passed', isBad: false }, { id: 'a2', name: 'second', state: 'failed', isBad: true },
  ] },
  { id: 'b', label: 'b.spec.ts', state: 'passed', isOpen: false, items: [{ id: 'b1', name: 'third', state: 'passed', isBad: false }] },
]
const lines = () => screen.getAllByRole('treeitem').filter(item => item.ariaSelected !== null)
const names = () => lines().map(option => option.textContent)

describe('the panes', () => {
  const panes = (props: Partial<Parameters<typeof Panes>[0]> = {}) => render(
    <Panes groups={groups} firstPick="a2" detail={id => <p>about {id}</p>} counts={{ all: 4, bad: 1 }} more="9 more files" isQuiet={false} words={words} {...props} />,
  )

  it('start at what matters, follow the keys, and open a group', () => {
    const onEnter = vi.fn()
    panes({ onEnter })
    expect(screen.getByText('about a2')).toBeTruthy()
    const list = screen.getByRole('tree')
    fireEvent.keyDown(list, { key: 'ArrowUp' })
    expect(screen.getByText('about a1')).toBeTruthy()
    fireEvent.keyDown(list, { key: 'Enter' })
    expect(onEnter).toHaveBeenCalledWith('a1')
    fireEvent.click(screen.getByRole('treeitem', { name: /b\.spec\.ts/u }))
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByText('about b1')).toBeTruthy()
  })

  it('show only what matters on request, and Escape goes back', () => {
    panes()
    fireEvent.click(screen.getByRole('button', { name: /Failed/u }))
    expect(names()).toEqual(['second'])
    expect(screen.queryByText('9 more files')).toBeNull()
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'Escape' })
    expect(names()).toEqual(['first', 'second'])
  })

  it('stay closed under one line when all is well', () => {
    panes({ isQuiet: true })
    expect(screen.queryByRole('tree')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'See all' }))
    expect(names()).toEqual(['first', 'second'])
  })

  it('draw only the lines in sight of a long list', () => {
    const items = Array.from({ length: 5000 }, (_, index) => ({ id: `t${index}`, name: `test ${index}`, state: 'passed' as const, isBad: false }))
    panes({ groups: [{ id: 'a', label: 'a', isOpen: true, items }], firstPick: 't0' })
    expect(lines().length).toBeLessThan(80)
  })
})

it('lines open in place and answer to the arrow keys', () => {
  render(<Rows items={[
    { id: '1', state: 'passed', name: 'Build', body: 'build log' }, { id: '2', state: 'waiting', name: 'Sign' },
    { id: '3', state: 'failed', name: 'Ship', note: 'no key', body: 'ship log', isOpen: true },
  ]} />)
  expect(screen.queryByText('build log')).toBeNull()
  const [build, ship] = screen.getAllByRole('button')
  build!.focus()
  fireEvent.click(build!)
  expect(screen.getByText('build log')).toBeTruthy()
  fireEvent.keyDown(build!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(ship)
})

it('a line without a body opens a page, and a person without a picture has a letter', () => {
  const onOpenPage = vi.fn()
  render(<Rows items={[{ id: '1', state: 'waiting', name: 'lin', lead: <Avatar name="lin" source="https://example.com/a.png" />, onOpenPage }]} />)
  fireEvent.click(screen.getByRole('button'))
  expect(onOpenPage).toHaveBeenCalledOnce()
  fireEvent.error(document.querySelector('img')!)
  expect(screen.getByText('L')).toBeTruthy()
})

it('a message is sent once, and can be sent again only when it was not taken', async () => {
  const onSend = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(<OnceButton label="Fix it" sentLabel="Asked" onSend={onSend} />)
  const button = () => screen.getByRole<HTMLButtonElement>('button')
  await act(async () => { fireEvent.click(button()); await Promise.resolve() })
  expect(button().disabled).toBe(false)
  await act(async () => { fireEvent.click(button()); await Promise.resolve() })
  expect([button().textContent, button().disabled]).toEqual(['Asked', true])
})

it('opening says so for a moment, and a place names its file and line', () => {
  vi.useFakeTimers()
  const onOpen = vi.fn()
  render(<CardFrame cardId="test"><CardHead state="failed" title="2 failed" facts={[{ text: '35 passed', state: 'passed' }]} parts={[{ state: 'failed', count: 2 }, { state: 'passed', count: 0 }]} />
    <FlashButton label="Open" doneLabel="Opened" onPress={() => {}} /><PlaceLink path="src/a/tree.ts" line={41} onOpen={onOpen} /></CardFrame>)
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  expect(screen.getByRole('status').textContent).toBe('Opened')
  act(() => { vi.advanceTimersByTime(1200) })
  expect(screen.getByRole('button', { name: 'Open' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'tree.ts:41' }))
  expect(onOpen).toHaveBeenCalledWith('src/a/tree.ts', 41)
})

// @vitest-environment jsdom
// The kinds of cards: what they are read from, what is drawn, and what stands in when they cannot be.
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatCard, ChatCardActions } from '../src/contract.ts'
import { ChatCardRegistry, type CardSurroundings } from '../src/client/model/registry.ts'
import { commandRun } from '../src/client/model/turn-commands.ts'
import { CardBoundary } from '../src/client/view/CardBoundary.tsx'

afterEach(cleanup)

const actions: ChatCardActions = {
  projectContent: async () => undefined, send: () => Promise.resolve(true), openFile: () => {}, openUrl: () => {},
}
const surroundings: CardSurroundings = { wordsOf: () => key => key, actions, sessionId: 'test' as SessionId, isLatest: true, isWriting: false, laterMessages: [], notes: [] }
const counter: ChatCard<number, 'common'> = {
  id: 'test/count', locale: 'common', View: ({ data }) => <b>{data} counted</b>,
  fromCommand: { read: ({ output }) => /^\d+$/u.test(output) ? Number(output) : undefined },
  fromFence: {
    language: 'oa-count',
    read: (text) => {
      if (text === 'one') return { kind: 'text', lines: ['just one'] }
      return /^\d+$/u.test(text) ? { kind: 'card', data: Number(text) } : undefined
    },
  },
}
const run = (callId: string, output: string) => commandRun(callId, 'count', output)!

describe('the kinds of cards', () => {
  it('keeps distinct subjects and isolates a broken reader', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => { report.mockRestore() })
    const registry = new ChatCardRegistry()
    registry.register({ ...counter, id: 'bad', fromCommand: { read() { throw new Error('bad') } } })
    registry.register({ ...counter, id: 'parity', fromFence: { ...counter.fromFence!, language: 'parity' }, keyOf: n => String(n % 2) })
    const reader = registry.reader.getSnapshot()
    const cards = reader.readCommands([run('a', '1'), run('b', '2'), run('c', '3')])
    expect(cards).toHaveLength(2)
    expect(reader.readFence('oa-count', '2'.repeat(65537), false)).toBeUndefined()
    render(<>{cards.map(card => <span key={card.key}>{card.draw(surroundings)}</span>)}</>)
    expect(document.body.textContent).toBe('2 counted3 counted')
  })

  it('draw the last command of a turn that they can read', () => {
    const registry = new ChatCardRegistry()
    registry.register(counter)
    const cards = registry.reader.getSnapshot().readCommands([run('1', '3'), run('2', '5'), run('3', 'nothing')])
    expect(cards).toHaveLength(1)
    render(cards[0]!.draw(surroundings))
    expect(screen.getByText('5 counted')).toBeTruthy()
  })

  it('read a fence as a card, as plain lines, or not at all', () => {
    const registry = new ChatCardRegistry()
    registry.register(counter)
    const { readFence } = { readFence: (language: string, text: string) => registry.reader.getSnapshot().readFence(language, text, false) }
    expect(readFence('oa-count', '7')).toHaveProperty('id', 'test/count')
    expect(readFence('oa-count', 'one')).toEqual({ lines: ['just one'] })
    expect(readFence('oa-count', '{broken')).toBeUndefined()
    expect(readFence('ts', '7')).toBeUndefined()
  })

  it('come and go, and none takes the place of another unnoticed', () => {
    const registry = new ChatCardRegistry()
    const release = registry.register(counter)
    expect(registry.languages.getSnapshot()).toEqual(['oa-count'])
    expect(() => registry.register(counter)).toThrow('registered already')
    expect(() => registry.register({ ...counter, id: 'other/count' })).toThrow('belongs to another card')
    release()
    release()
    expect(registry.languages.getSnapshot()).toEqual([])
    expect(registry.reader.getSnapshot().readFence('oa-count', '7', false)).toBeUndefined()
  })
})

it('a card that throws leaves only its own place to what stands under it', () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  const Broken = (): never => { throw new Error('no') }
  render(<><p>before</p><CardBoundary cardId="test/broken" fallback={<code>source</code>}><Broken /></CardBoundary><p>after</p></>)
  expect(document.body.textContent).toBe('beforesourceafter')
})

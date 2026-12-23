// @vitest-environment jsdom
// The choice: what is read while it is written and when it is whole, and taking an option with the mouse and the keys.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatCardActions } from '../src/contract.ts'
import { ChooseCard } from '../src/client/cards/choose/ChooseCard.tsx'
import { chooseWords } from '../src/client/cards/choose/locales.ts'
import { readChoice, takenOption, takingMessage, type Choice } from '../src/client/cards/choose/model.ts'

afterEach(cleanup)

const whole = {
  question: 'Where to filter?', detail: 'All three were tried.',
  options: [
    { name: 'Data', summary: 'Fastest', icon: 'layers', value: 9, unit: 'ms', caption: '10k nodes', rating: 'good', recommended: true, points: [{ kind: 'good', text: 'Draws once' }, { kind: 'odd', text: 'x' }, { kind: 'cost' }] },
    { name: 'Hide', summary: 'Smallest', value: 86, unit: 'ms', rating: 'bad' },
    { name: 'Worker', summary: 'Never blocks', unknown: 1 },
  ],
}
const choice = (value: unknown = whole): Choice => {
  const reading = readChoice(JSON.stringify(value), false)
  if (reading?.kind !== 'card') throw new Error('not a card')
  return reading.data
}

describe('reading a choice', () => {
  it('keeps what fits and drops the rest', () => {
    const { options, recommended } = choice()
    expect(recommended).toBe(0)
    expect(options.map(option => option.name)).toEqual(['Data', 'Hide', 'Worker'])
    expect(options[0]?.points).toEqual([{ kind: 'good', text: 'Draws once' }])
    expect(options[2]).toMatchObject({ value: undefined, icon: undefined, isGrowing: false })
  })

  it('is a card from the first letter on, and only its last option is unfinished', () => {
    const text = JSON.stringify(whole)
    for (let end = 0; end < text.length; end++) {
      const reading = readChoice(text.slice(0, end), true)
      if (reading?.kind !== 'card') throw new Error(`no card at ${end}`)
      expect(reading.data.options.slice(0, -1).every(option => !option.isGrowing)).toBe(true)
    }
    expect(readChoice(text, true)).toEqual(readChoice(text, false))
    expect(readChoice('const x = 1', true)).toBeUndefined()
  })

  it('turns into plain lines when there is no choice, and stays code when it is broken', () => {
    expect(readChoice('{"question":"Q","options":[{"name":"A","summary":"a","value":3,"unit":"ms"}]}', false)).toEqual({ kind: 'text', lines: ['Q', 'A — a', '3 ms'] })
    expect(readChoice('{"question":"Q","options":[{"name":"A"},{"name":"B","summary":"b"}]}', false)).toEqual({ kind: 'text', lines: ['Q', 'A', 'B — b'] })
    expect(readChoice('{"question":"Q"', false)).toBeUndefined()
    expect(readChoice('[1]', false)).toBeUndefined()
    expect(readChoice('{"x":1}', false)).toBeUndefined()
  })

  it('finds what was taken in whatever language it was said', () => {
    const { options } = choice()
    const sentences = Object.values(chooseWords).map(words => words.taking)
    for (const sentence of sentences) expect(takenOption(options, ['hm', ` ${takingMessage(sentence, 'Hide')}\n`], sentences)).toBe(1)
    expect(takenOption(options, ['Hide'], sentences)).toBeUndefined()
    expect(takingMessage('用{name}。', 'Web Worker')).toBe('用 Web Worker。')
    expect(takingMessage('用{name}。', '数据层')).toBe('用数据层。')
  })
})

describe('taking an option', () => {
  const t = (key: string, params: Record<string, unknown> = {}) => key === 'taking' ? `Use ${String(params.name)}.` : key
  const show = (data = choice(), laterMessages: readonly string[] = [], isTaken = true) => {
    const send = vi.fn(() => Promise.resolve(isTaken))
    const actions: ChatCardActions = { projectContent: async () => undefined, send, openFile: () => {}, openUrl: () => {} }
    render(<ChooseCard data={data} actions={actions} sessionId={'test' as SessionId} isLatest isWriting={false} laterMessages={laterMessages} run={undefined} notes={[]} t={t} />)
    return send
  }
  const checked = () => screen.queryAllByRole('radio').filter(option => option.ariaChecked === 'true').map(option => option.ariaLabel)

  it('starts at the recommended one, follows the keys, and sends once', async () => {
    const send = show()
    expect(checked()).toEqual(['Data'])
    const group = screen.getByRole('radiogroup')
    fireEvent.keyDown(group, { key: 'ArrowLeft' })
    expect(checked()).toEqual(['Worker'])
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Worker' }))
    fireEvent.keyDown(group, { key: '1', metaKey: true })
    expect(checked()).toEqual(['Worker'])
    fireEvent.keyDown(group, { key: '2' })
    await act(async () => { fireEvent.keyDown(group, { key: 'Enter' }) })
    fireEvent.keyDown(group, { key: 'Enter' })
    expect(send.mock.calls).toEqual([['Use Hide.']])
    expect(screen.getByText('taken')).toBeTruthy()
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('picks with a press on the card and takes only with its button', async () => {
    const send = show(choice({ ...whole, options: whole.options.slice(1) }))
    expect(checked()).toEqual([])
    fireEvent.click(screen.getByText('Never blocks'))
    expect(checked()).toEqual(['Worker'])
    expect(send).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(within(screen.getByRole('radio', { name: 'Hide' })).getByRole('button')) })
    expect(send).toHaveBeenCalledWith('Use Hide.')
  })

  it('can be taken again when the message was not', async () => {
    show(choice(), [], false)
    await act(async () => { fireEvent.click(screen.getAllByRole('button')[0]!) })
    expect(screen.getAllByRole('button')).toHaveLength(3)
  })

  it('is settled when the conversation is opened again', () => {
    show(choice(), ['Use Worker.'])
    expect(checked()).toEqual(['Worker'])
    expect(screen.queryAllByRole('button')).toEqual([])
  })
})

/** The state of a terminal tab, as the canvas checks a record before it hands the record to the kind. */
import { directoryPlace } from '@deepseek-ai/dsh-api-terminal-controller/client'
import { describe, expect, it } from 'vitest'
import { terminalStateSchema } from '../src/client/state.ts'

describe('terminalStateSchema', () => {
  it('takes a terminal and the key the Host keeps it under', () => {
    const state = { terminalId: '6f1c2d3e-4567-489a-abcd-ef0123456789', place: 'directory:~' }
    expect(terminalStateSchema.parse(state)).toEqual(state)
  })

  it('keeps a directory with spaces and Chinese in it as it was given', () => {
    const place = directoryPlace('/users/me/工作 目录')
    expect(terminalStateSchema.parse({ terminalId: 'terminal-1', place })).toEqual({ terminalId: 'terminal-1', place })
  })

  it.each([
    { name: 'no terminal', state: { place: 'directory:~' } },
    { name: 'no place', state: { terminalId: 'terminal-1' } },
    { name: 'an empty terminal identity', state: { terminalId: '', place: 'directory:~' } },
    { name: 'a terminal identity with a space in it', state: { terminalId: 'terminal 1', place: 'directory:~' } },
    { name: 'a terminal identity longer than the Host accepts', state: { terminalId: 'x'.repeat(129), place: 'directory:~' } },
    { name: 'a terminal identity that is not text', state: { terminalId: 7, place: 'directory:~' } },
    { name: 'an empty place', state: { terminalId: 'terminal-1', place: '' } },
    { name: 'a key with nothing after the directory mark', state: { terminalId: 'terminal-1', place: 'directory:' } },
    { name: "the key of a conversation's terminal", state: { terminalId: 'terminal-1', place: 'session:abc' } },
    { name: 'a field that is not part of the state', state: { terminalId: 'terminal-1', place: 'directory:~', title: 'zsh' } },
  ])('refuses $name, as a record the canvas cannot open', ({ state }) => {
    expect(terminalStateSchema.safeParse(state).success).toBe(false)
  })
})

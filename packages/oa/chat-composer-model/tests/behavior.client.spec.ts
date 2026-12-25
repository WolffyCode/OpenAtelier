import { hintOf } from '../src/behavior.ts'
import { expect, it } from 'vitest'

it('describes the DSH bindings without handling editor events', () => {
  expect(hintOf('running', 'ready').parts.map(part => [part.key, part.action])).toEqual([
    [{ key: 'Enter' }, 'steer'], [{ key: 'Enter', ctrl: true }, 'queue'], [{ key: 'Escape' }, 'stop'],
  ])
  expect(hintOf('running', 'ready', true).parts.map(part => [part.key, part.action])).toEqual([
    [{ key: 'Enter' }, 'requeue'], [{ key: 'Enter', ctrl: true }, 'steer'], [{ key: 'Escape' }, 'stop'],
  ])
  expect(hintOf('awaiting', 'ready').parts.map(part => part.action)).toEqual(['queue'])
  expect(hintOf('idle', 'ready').parts).toEqual([])
  // A message for somebody else never joins the turn.
  expect(hintOf('running', 'ready', false, true).parts.map(part => part.action)).toEqual(['queueFor', 'stop'])
  expect(hintOf('awaiting', 'ready', false, true).parts.map(part => part.action)).toEqual(['queueFor'])
  expect(hintOf('draft', 'none').parts[0]?.key).toBeNull()
  expect(hintOf('draft', 'loading').parts[0]?.action).toBe('cliLoading')
})

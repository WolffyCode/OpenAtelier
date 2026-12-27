import { hintOf } from '../src/behavior.ts'
import { expect, it } from 'vitest'

const steers = { plain: 'steer', accelerated: 'queue' } as const

it('describes the DSH bindings without handling editor events', () => {
  expect(hintOf('running', 'ready', steers, false).parts.map(part => [part.key, part.action])).toEqual([
    [{ key: 'Enter' }, 'steer'], [{ key: 'Enter', ctrl: true }, 'queue'], [{ key: 'Escape' }, 'stop'],
  ])
  expect(hintOf('awaiting', 'ready', { plain: 'interrupt', accelerated: 'interrupt' }, false).parts.map(part => part.action)).toEqual(['interrupt', 'stop'])
  expect(hintOf('idle', 'ready', steers, false).parts).toEqual([])
  // A message for somebody else never joins the turn.
  expect(hintOf('running', 'ready', steers, true).parts.map(part => part.action)).toEqual(['queueFor', 'stop'])
  expect(hintOf('awaiting', 'ready', steers, true).parts.map(part => part.action)).toEqual(['queueFor', 'stop'])
  expect(hintOf('draft', 'none', steers, false).parts[0]?.key).toBeNull()
  expect(hintOf('draft', 'loading', steers, false).parts[0]?.action).toBe('cliLoading')
})

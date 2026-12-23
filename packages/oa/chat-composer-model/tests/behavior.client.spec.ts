import { hintOf } from '../src/behavior.ts'
import { expect, it } from 'vitest'

it('describes the DSH bindings without handling editor events', () => {
  expect(hintOf('running', 'ready').parts.map(part => [part.key, part.action])).toEqual([
    [{ key: 'Enter' }, 'steer'], [{ key: 'Enter', ctrl: true }, 'queue'], [{ key: 'Escape' }, 'stop'],
  ])
  expect(hintOf('running', 'ready', true).parts.map(part => [part.key, part.action])).toEqual([
    [{ key: 'Enter' }, 'requeue'], [{ key: 'Enter', ctrl: true }, 'steer'], [{ key: 'Escape' }, 'stop'],
  ])
  expect(hintOf('awaiting', 'ready').parts.map(part => part.action)).toEqual(['approve', 'reject', 'explain'])
  expect(hintOf('idle', 'ready').parts).toEqual([])
  expect(hintOf('draft', 'none').parts[0]?.key).toBeNull()
  expect(hintOf('draft', 'loading').parts[0]?.action).toBe('cliLoading')
})

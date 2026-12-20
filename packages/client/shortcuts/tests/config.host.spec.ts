import { expect, it } from 'vitest'
import { apply } from '../src/index.ts'

it('registers no Host behavior', () => {
  expect(() => { apply() }).not.toThrow()
})

import { expect, it } from 'vitest'
import { z } from 'zod'
import { editorStateSchema } from '../src/client/state.ts'

it('keeps the path alone, as plain JSON', () => {
  const state = { path: '/work/readme.md' }
  expect(editorStateSchema.parse(state)).toStrictEqual(state)
  expect(z.json().safeParse(editorStateSchema.parse(state)).success).toBe(true)
})

it.each([{}, { path: '' }, { path: 'readme.md' }, { path: 3 }, { path: '/a', line: 1 }])('reads %o as a broken record', (state) => {
  expect(editorStateSchema.safeParse(state).success).toBe(false)
})

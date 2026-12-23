import { expect, it } from 'vitest'
import { answered, readAsk } from '../src/client/cards/ask/model.ts'

it('restores a complete reply only when every question matches', () => {
  const reading = readAsk('{"questions":[{"question":"Color","options":["A","B"],"answer":"C"},{"question":"Where"}]}', false)
  if (reading?.kind !== 'card') throw new Error('missing form')
  expect(reading.data.questions[0]?.initial).toEqual([])
  expect(reading.data.questions[1]?.custom).toBe(true)
  expect(answered(reading.data, ['ok\nColor：A\nWhen：today'])).toBeUndefined()
  expect(answered(reading.data, ['ok\nColor：A\nWhere：here'])).toEqual(['A', 'here'])
  expect(readAsk('{"questions":[{}]}', false)).toBeUndefined()
  expect(readAsk('{"questions":[{"question":"Color"},{"que', true)).toHaveProperty('kind', 'card')
})

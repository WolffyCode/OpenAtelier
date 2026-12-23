// JSON that is still being written gives what is finished, and never something else than the finished text would.
import { expect, it } from 'vitest'
import { readJson } from '../src/client/model/json.ts'
import { notesIn } from '../src/client/model/notes.ts'

const whole = { question: 'Where, "exactly"?', options: [{ name: 'a\\b', value: 9, isBest: true }, { name: '{c', value: -1.5, tags: [] }], last: null }

it('agrees with the finished text at every point on the way', () => {
  const text = JSON.stringify(whole, null, 1)
  for (let end = 1; end < text.length; end++) {
    const part = readJson(text.slice(0, end), true) as Partial<typeof whole> | undefined
    if (part === undefined) throw new Error(`nothing at ${end}: ${text.slice(0, end)}`)
    if (part.question !== undefined) expect(part.question).toBe(whole.question)
    for (const [index, option] of (part.options ?? []).entries()) expect(whole.options[index]).toMatchObject(option)
  }
  expect(readJson(text, true)).toEqual(whole)
})

it('is strict once the text is finished', () => {
  expect(readJson('{"a":1', false)).toBeUndefined()
  expect(readJson('{"a":1', true)).toEqual({})
  expect(readJson('', true)).toBeUndefined()
  expect(readJson('words', true)).toBeUndefined()
})

it('reads notes out of a reply and drops the ones about nothing', () => {
  const reply = 'Two failed.\n```oa-note\n[{"about":"keeps parents","text":"src is missing"},{"text":"x"}]\n```\nDone.\n```oa-note\nbroken\n```'
  expect(notesIn(reply)).toEqual([{ about: 'keeps parents', text: 'src is missing' }])
})

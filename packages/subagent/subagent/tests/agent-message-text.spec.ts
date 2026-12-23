/** What one Agent wrote to another, without what only the recipient's model is told. */
import { expect, it } from 'vitest'
import { senderLine, writtenContent } from '../src/agent-message-text.ts'
import { withResultDeliveryGuidance } from '../src/continuation-messages.ts'

const words = (text: string) => ({ type: 'text' as const, text })

it('takes the task out from between the sender and the guidance', () => {
  const task = [words('Look around.'), words('Then tell.')]
  expect(writtenContent(withResultDeliveryGuidance([words(senderLine('/root')), ...task]))).toEqual(task)
  expect(writtenContent([words(senderLine('/root')), ...task])).toEqual(task)
})

it('leaves a message without either as it is', () => {
  const task = [words('Agent of change')]
  expect(writtenContent(task)).toEqual(task)
  expect(writtenContent([])).toEqual([])
})

/** Positions belong to the reply, including an in-place update. */
import { expect, test } from 'vitest'
import { replyBoundary } from '../src/client/directory/history.ts'

test('a reply keeps its end and native id unless the end crossed the next prompt', () => {
  const position = { epoch: 'e', anchorSeq: 1, seq: 3 }
  const reply = { position, nativeMessageId: 'one' }
  expect(replyBoundary(reply, { ...position, anchorSeq: 4 })).toEqual({
    boundaryCursor: { epoch: 'e', seq: 3 }, boundaryMessageId: 'one',
  })
  expect(replyBoundary({ position })).toEqual({ boundaryCursor: { epoch: 'e', seq: 3 } })
  expect(replyBoundary(reply, { ...position, anchorSeq: 3 })).toBeUndefined()
  expect(replyBoundary(reply, { ...position, epoch: 'later', anchorSeq: 4 })).toBeUndefined()
  expect(replyBoundary({ nativeMessageId: 'two' })).toEqual({ boundaryMessageId: 'two' })
  expect(replyBoundary({})).toBeUndefined()
})

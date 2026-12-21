/** The outlet hands each frame out in the run that builds it, to readers in the order they asked. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { type Offer, outlet } from '../src/leases.ts'

/** @param frames Frames to offer, undefined for one that builds nothing.
 * @yields An offer per frame.
 */
async function* offers(frames: readonly (string | undefined)[]): AsyncGenerator<Offer<string>> {
  for (const frame of frames) {
    await Promise.resolve()
    yield () => frame
  }
}

test('readers who ask at once get the frames in order, skipping offers that build nothing', async () => {
  const stream = outlet(offers(['a', undefined, 'b']))
  const results = await Promise.all([stream.next(), stream.next(), stream.next()])
  assert.deepEqual(results, [{ done: false, value: 'a' }, { done: false, value: 'b' }, { done: true, value: undefined }])
  assert.deepEqual(await stream.next(), { done: true, value: undefined })
})

test('a reader who returns ends the stream, and a waiting reader is told it ended', async () => {
  const stream = outlet(offers(['a', 'b']))
  assert.deepEqual(await stream.next(), { done: false, value: 'a' })
  const waiting = stream.next()
  assert.deepEqual(await stream.return?.(), { done: true, value: undefined })
  assert.deepEqual(await waiting, { done: true, value: undefined })
  assert.deepEqual(await stream.next(), { done: true, value: undefined })
})

test('a failing stream fails the reader who waits and ends for the rest', async () => {
  async function* failing(): AsyncGenerator<Offer<string>> {
    await Promise.resolve()
    yield () => 'a'
    throw new Error('stream failed')
  }
  const stream = outlet(failing())
  const results = await Promise.allSettled([stream.next(), stream.next(), stream.next()])
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected', 'fulfilled'])
  assert.deepEqual(results[2], { status: 'fulfilled', value: { done: true, value: undefined } })
})

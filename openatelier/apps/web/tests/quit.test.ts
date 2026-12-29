import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quitting } from '../src/quit.ts'

function page(request: () => Promise<unknown> = async () => ({})) {
  const steps: string[] = []
  const exit = quitting({
    save: async () => { steps.push('save') }, leave: () => { steps.push('leave') }, done: () => { steps.push('done') },
    request: () => { steps.push('request'); return request() },
  })
  return { steps, exit }
}

test('the canvas is stored first, the workspace goes once accepted, and the end is the lost connection', async () => {
  const { steps, exit } = page()
  assert.equal(exit.disconnected(), false)
  await exit.quit()
  assert.deepEqual(steps, ['save', 'request', 'leave'])
  assert.equal(exit.disconnected(), true)
  assert.equal(exit.disconnected(), true)
  assert.deepEqual(steps, ['save', 'request', 'leave', 'done'])
})

test('a refused quit leaves the workspace, and a later disconnection is a failure again', async () => {
  const { steps, exit } = page(async () => { throw new Error('refused') })
  await assert.rejects(exit.quit(), /refused/)
  assert.equal(exit.disconnected(), false)
  assert.deepEqual(steps, ['save', 'request'])
})

test('an answer lost with the connection still counts as the end', async () => {
  const answer = Promise.withResolvers<unknown>()
  const { steps, exit } = page(() => answer.promise)
  const quit = exit.quit()
  await Promise.resolve()
  assert.equal(exit.disconnected(), true)
  answer.reject(new Error('lost'))
  await quit
  assert.deepEqual(steps, ['save', 'request', 'leave', 'done'])
})

test('a layout that cannot be stored stops the quit before anything ends', async () => {
  const steps: string[] = []
  const exit = quitting({
    save: async () => { throw new Error('unsaved') }, request: async () => { steps.push('request') },
    leave: () => { steps.push('leave') }, done: () => { steps.push('done') },
  })
  await assert.rejects(exit.quit(), /unsaved/)
  assert.equal(exit.disconnected(), false)
  assert.deepEqual(steps, [])
})

/** What goes on without a window: the queue is Paseo's, and nothing of ours sends on its behalf. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { methods } from '@openatelier/contracts-backend'
import { readConfiguration } from '@openatelier/backend-core-configuration'
import { createPaseoRuntime } from '@openatelier/paseo-service-runtime'
import { bind } from '../src/bridge.ts'
import { fixture, layoutBackend, localHost, received, setup, type Served } from './local.ts'

function service(t: TestContext) {
  const { config } = readConfiguration(fixture(t))
  const host = localHost(config.dataRoot)
  const release = join(process.env.HOME!, 'reply')
  return {
    start() {
      const bridge = bind(config, createPaseoRuntime({ ...config, host }))
      function open() {
        const window = new AbortController()
        const backend: Served = { ...bridge.backend(window.signal), ...layoutBackend(bridge.dataRoot) }
        return { backend, leave: () => window.abort() }
      }
      return { open, close: bridge.close }
    },
    finishTurn: () => writeFileSync(release, ''),
    holdTurns: () => rmSync(release),
  }
}

/** The messages that reached the CLI. Paseo joins those that waited into one turn, each followed by its receipt. */
function delivered() {
  const turns = received().filter(row => row.method === 'turn/start').map(row => String(row.input[0].text))
  return turns.flatMap(text => text.split(/\s*<paseo-message [^>]*\/>\s*/)).filter(text => text)
}

async function queue(backend: Served, agentId: string, texts: string[]) {
  for (const text of texts) await backend[methods.send](agentId, text, { messageId: randomUUID(), activeTurnBehavior: 'queue' })
}

test('queued messages go out in order after the last window has closed, and after a restart that nobody watches', { timeout: 60_000 }, async (t) => {
  const { start, finishTurn, holdTurns } = service(t)
  let running = start()
  try {
    const first = running.open()
    const input = await setup(t, first.backend)
    const { agentId } = input
    await first.backend[methods.create]({ ...input, initialPrompt: 'hold' })
    await t.waitFor(() => assert.deepEqual(delivered(), ['hold']))
    await queue(first.backend, agentId, ['one', 'two'])
    first.leave()
    finishTurn()
    await t.waitFor(() => assert.deepEqual(delivered(), ['hold', 'one', 'two']), { timeout: 10_000 })
    holdTurns()

    const second = running.open()
    await t.waitFor(async () => assert.equal((await second.backend[methods.get]({ agentId }))!.agent.status, 'idle'))
    await second.backend[methods.send](agentId, 'hold', { messageId: randomUUID() })
    await queue(second.backend, agentId, ['three', 'four'])
    await running.close()
    assert.deepEqual(delivered().slice(3), ['hold'])
    running = start()
    await t.waitFor(() => assert.deepEqual(delivered().slice(4), ['three', 'four']), { timeout: 20_000 })
    const last = running.open()
    const source = last.backend[methods.watchQueue](agentId)
    const stop = source.subscribe(() => {}, assert.fail)
    await t.waitFor(() => assert.deepEqual(source.getSnapshot()?.data?.items, []))
    stop()
    assert.deepEqual(delivered().slice(4), ['three', 'four'], 'opening a window sends nothing again')
  } finally { await running.close() }
})

test('a queue that the user stopped stays put over a restart until the user goes on', { timeout: 60_000 }, async (t) => {
  const { start } = service(t)
  let running = start()
  try {
    const { backend } = running.open()
    const input = await setup(t, backend)
    const { agentId } = input
    await backend[methods.create]({ ...input, initialPrompt: 'hold' })
    await t.waitFor(() => assert.deepEqual(delivered(), ['hold']))
    await queue(backend, agentId, ['later'])
    await backend[methods.cancel](agentId)
    await t.waitFor(async () => assert.equal((await backend[methods.get]({ agentId }))!.agent.status, 'idle'))
    await running.close()
    running = start()
    const again = running.open().backend
    const source = again[methods.watchQueue](agentId)
    const stop = source.subscribe(() => {}, assert.fail)
    await t.waitFor(() => assert.deepEqual(source.getSnapshot()?.data?.items.map(item => [item.text, item.held]), [['later', true]]), { timeout: 20_000 })
    await new Promise(resolve => setTimeout(resolve, 1000))
    assert.deepEqual(delivered(), ['hold'])
    const [item] = source.getSnapshot()!.data!.items
    await again[methods.promoteQueued](agentId, item!.id, 'interrupt')
    await t.waitFor(() => assert.deepEqual(delivered(), ['hold', 'later']))
    stop()
  } finally { await running.close() }
})

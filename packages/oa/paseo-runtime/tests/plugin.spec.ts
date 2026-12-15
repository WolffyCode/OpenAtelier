import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { apply, type Runtime } from '../src/index.ts'
import { fixture } from './fixture.ts'

vi.mock('../src/resources.ts', () => ({ serverResources: () => ({ supervisor: 'fixture', version: '0.21.4' }) }))

test('the runtime registers before publication and unregisters after disposal', async (context) => {
  const { config, stops, starts, close } = fixture(context)
  vi.doMock('@getpaseo/server/daemon-control', () => config.control)
  vi.doMock('@getpaseo/client/node', () => ({ createHostClient: config.client }))
  const dispose = vi.fn()
  const effects: Array<() => void | Promise<void>> = []
  const register = vi.fn(() => dispose)
  const services: Runtime<unknown>[] = []
  const host: Parameters<typeof apply>[0] = {
    workspaceRegistry: { activities: { register } },
    provide(key, runtime) {
      assert.equal(key, 'oaPaseoRuntime')
      assert.equal(register.mock.calls.length, services.length + 1)
      services.push(runtime)
    },
    effect(setup) { effects.push(setup()) },
  }
  const { root, channel, installationId } = config
  const settings = { root, channel, installationId, deploymentRoot: root }
  await apply(host, settings)
  assert.equal(starts.length, 0)
  const lease = await services[0]!.acquire(new AbortController().signal)
  for (const cleanup of effects.reverse()) {
    await cleanup()
  }
  assert.ok(lease.lost.aborted)
  assert.equal(stops.length, 1)
  assert.equal(dispose.mock.calls.length, 1)
  const original = Object.getOwnPropertyDescriptor(process.versions, 'electron')
  Object.defineProperty(process.versions, 'electron', { value: 'fixture', configurable: true })
  try {
    await apply(host, { ...settings, timeoutMs: 1000, retries: 1, retryDelayMs: 1 })
    await services[1]!.acquire(new AbortController().signal)
    assert.equal(starts[1]!.env.ELECTRON_RUN_AS_NODE, '1')
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
    context.onTestFinished(() => { warn.mockRestore() })
    const failure = new Error('unconfirmed')
    config.control.stopDaemonInstance = async () => { throw failure }
    const result = await services[1]!.stop('quit', performance.now() + 5000, new AbortController().signal)
    assert.deepEqual(result, { kind: 'pending', reason: 'unconfirmed' })
    assert.equal(warn.mock.calls.length, 1)
    assert.equal(warn.mock.calls[0]?.[0], failure)
    await services[1]!.acquire(new AbortController().signal)
    close.mockRejectedValue('synthetic rejection')
    await services[1]!.stop('quit', performance.now() + 5000, new AbortController().signal)
    const warning = warn.mock.calls[1]?.[0]
    assert.ok(warning instanceof Error)
    assert.equal(warning.cause, 'synthetic rejection')
  } finally {
    if (original) {
      Object.defineProperty(process.versions, 'electron', original)
    } else {
      Reflect.deleteProperty(process.versions, 'electron')
    }
  }
})

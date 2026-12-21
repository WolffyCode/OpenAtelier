import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/agent-contracts/public'
import { InterruptibleActivityRegistry } from '@deepseek-ai/dsh-workspace/interruptible-activity'
import { apply, type Runtime } from '../src/index.ts'
import { fixture } from './fixture.ts'

vi.mock('../src/resources.ts', () => ({ serverResources: () => ({ supervisor: 'fixture', version: '0.22.2' }) }))

const oaHostSource = { local: () => ({ id: brandString<HostId>('host-1'), name: 'local', isLocal: true, online: true }) }

test('the runtime registers before publication and unregisters after disposal', async (context) => {
  const { config, stops, starts, close } = fixture(context)
  vi.doMock('@getpaseo/server/daemon-control', () => config.control)
  vi.doMock('@getpaseo/client/node', () => ({ createHostClient: config.client }))
  const dispose = vi.fn()
  const effects: Array<() => void | Promise<void>> = []
  const register = vi.fn((..._args: unknown[]) => dispose)
  const services: Runtime<unknown>[] = []
  const host: Parameters<typeof apply>[0] = {
    oaHostSource,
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
  // The registration ends with the confirmed stop, so the registry knows the runtime is destroyed.
  assert.deepEqual(dispose.mock.calls, [[{ kind: 'stopped' }]])
  assert.deepEqual(register.mock.calls.map(call => call.at(1)), ['oa-paseo-runtime'])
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

test('a runtime removed while its thaw failed keeps updates blocked until its disposal confirms the stop', async (context) => {
  const { config } = fixture(context)
  vi.doMock('@getpaseo/server/daemon-control', () => config.control)
  vi.doMock('@getpaseo/client/node', () => ({ createHostClient: config.client }))
  const registry = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const effects: Array<() => void | Promise<void>> = []
  const services: Runtime<unknown>[] = []
  const host: Parameters<typeof apply>[0] = {
    oaHostSource,
    workspaceRegistry: { activities: registry },
    provide(_key, runtime) { services.push(runtime) },
    effect(setup) { effects.push(setup()) },
  }
  const { root, channel, installationId } = config
  await apply(host, { root, channel, installationId, deploymentRoot: root })
  const signal = new AbortController().signal
  await registry.freeze(signal)
  services[0]!.thaw = () => { throw new Error('thaw failed') }
  assert.throws(() => { registry.thaw() }, /did not thaw/)
  // While the failed thaw is outstanding, the next update is refused.
  await assert.rejects(registry.freeze(signal), /retry thaw first/)
  for (const cleanup of effects.reverse()) {
    await cleanup()
  }
  await registry.freeze(signal)
  registry.thaw()
})

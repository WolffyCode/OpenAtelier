import type { RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol'
import type { HostId, PluginId, WireItem } from '@openatelier/backend-contract'
import { expect, it, vi } from 'vitest'
import { type BackendWireCalls, remoteBackend } from '../src/client/remote-backend.ts'

const hostId = 'here' as HostId
const carrierLost = Object.assign(new Error('Socket closed'), { code: 'gateway/carrier-lost' })

function setup(read: () => AsyncGenerator<WireItem> = async function* () {}) {
  const call = vi.fn<BackendWireCalls['call']>()
  const dispose = vi.fn()
  const watch = vi.fn<BackendWireCalls['watch']>(() => ({
    [Symbol.asyncIterator]: read, dispose, send: () => {}, end: () => {},
  } satisfies RemoteStreamHandle<WireItem, never>))
  return { call, watch, dispose, host: remoteBackend({ call, watch }).host(hostId) }
}

it('sends the name and the arguments, less what cannot leave the window, and gives the answer back', async () => {
  const { call, host } = setup()
  call.mockResolvedValue({ ok: true, value: { ok: true, value: { messageId: 'm' } } })
  await expect(host.withoutHooks(['roles' as PluginId]).chat.send('a', 'hi', { messageId: 'm' })).resolves.toEqual({ messageId: 'm' })
  expect(call).toHaveBeenCalledWith(hostId, 'chat.send', [{ value: 'a' }, { value: 'hi' }, { value: { messageId: 'm' } }], ['roles'])
  await host.workspace.archive('w', undefined, { force: true })
  expect(call.mock.lastCall?.[2]).toEqual([{ value: 'w' }, {}, { value: { force: true } }])
})

it('rebuilds the error of the backend, and says of a lost connection what the official client says', async () => {
  const { call, host } = setup()
  call.mockResolvedValueOnce({ ok: true, value: { ok: false, failure: { message: 'No', userMessage: 'Not now', added: 1 } } })
  await expect(host.chat.cancel('a')).rejects.toMatchObject({ message: 'No', userMessage: 'Not now', added: 1 })
  call.mockResolvedValueOnce({ ok: false, error: { code: 'gateway/carrier-lost', message: 'gone', details: { endpoint: 'x' } } as never })
  await expect(host.chat.cancel('a')).rejects.toMatchObject({ code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' })
})

it('reads a subscription until its reader leaves, and rejects when it ends in any other way', async () => {
  const read = async (items: () => AsyncGenerator<WireItem>) => {
    const found: unknown[] = []
    try {
      for await (const item of setup(items).host.agents.watch()) found.push(item)
    } catch (error) { return { found, error } }
    return { found }
  }
  const item: WireItem = { kind: 'snapshot', value: { entries: [] } }
  expect(await read(async function* () { yield item })).toMatchObject({ found: [item], error: { code: 'DAEMON_CONNECTION_LOST' } })
  expect(await read(async function* () { yield item; throw carrierLost })).toMatchObject({ found: [item], error: { code: 'DAEMON_CONNECTION_LOST' } })
  expect(await read(async function* () { yield { kind: 'failed', failure: { message: 'Away', code: 'oa/kernel-offline' } } }))
    .toMatchObject({ found: [], error: { code: 'oa/kernel-offline' } })

  const { host, dispose } = setup(async function* () { yield item })
  const watch = host.agents.watch()
  for await (const _ of watch) watch.dispose()
  expect(dispose).toHaveBeenCalled()
})

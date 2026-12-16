/** The shared account read: one read per connection, joined while in progress, and never a stale answer. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { ClaudeAccount } from '../src/account.ts'
import { diagnosticOf, fakePaseo, fakeRuntime } from './fake-paseo.ts'

const signal = new AbortController().signal

test('a read replaced while it was awaited answers with the newer read', async () => {
  const { client, calls, state } = fakePaseo()
  const { runtime, acquire } = fakeRuntime(client)
  const account = new ClaudeAccount(runtime, vi.fn())
  const lease = await acquire(signal)
  const old = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(old.promise)
  const reading = account.read(lease)
  const joined = account.read(lease)
  account.forget()
  state.diagnostic = diagnosticOf('{"loggedIn":false}')
  old.resolve({ diagnostic: diagnosticOf('{"loggedIn":true}') })
  assert.deepEqual(await Promise.all([reading, joined]), ['required', 'required'])
  assert.equal(account.known(lease.generation), 'required')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 2)
})

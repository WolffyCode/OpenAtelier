/** The shared account read: one read per connection, joined while in progress, and never a stale answer. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { ClaudeAccount } from '../src/account.ts'
import { ProviderFailure } from '../src/failure.ts'
import { Guard } from '../src/leases.ts'
import { diagnosticOf, fakePaseo, fakeRuntime, forgetAccount } from './fake-paseo.ts'

const signal = new AbortController().signal

test('a read replaced while it was awaited answers with the newer read', async () => {
  const { client, calls, state } = fakePaseo()
  const { runtime, acquire } = fakeRuntime(client)
  const account = new ClaudeAccount(runtime, vi.fn())
  const lease = await acquire(signal)
  const old = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(old.promise)
  const reading = account.login(new Guard(lease, signal))
  const joined = account.login(new Guard(lease, signal))
  forgetAccount(account)
  state.diagnostic = diagnosticOf('{"loggedIn":false}')
  old.resolve({ diagnostic: diagnosticOf('{"loggedIn":true}') })
  assert.deepEqual(await Promise.all([reading, joined]), ['required', 'required'])
  assert.equal(account.known(lease.generation), 'required')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 2)
})

test('a read that outlives its connection neither reads again on it nor changes the newer connection', async () => {
  const { client, calls, state } = fakePaseo()
  const { runtime, acquire, leases } = fakeRuntime(client)
  const account = new ClaudeAccount(runtime, vi.fn())
  const notified = vi.fn()
  account.watch(notified)
  const first = await acquire(signal)
  const old = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(old.promise)
  const stale = account.login(new Guard(first, signal))
  leases[0]?.lost.abort()
  const second = await acquire(signal)
  state.diagnostic = diagnosticOf('{"loggedIn":false}')
  assert.equal(await account.login(new Guard(second, signal)), 'required')
  old.resolve({ diagnostic: diagnosticOf('{"loggedIn":true}') })
  await assert.rejects(stale, (error: unknown) => error instanceof ProviderFailure && error.code === 'offline')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 2)
  assert.deepEqual([account.known(first.generation), account.known(second.generation)], [undefined, 'required'])
  assert.equal(notified.mock.calls.length, 1)
})

test('a request that is no longer live cannot make its connection read the account again', async () => {
  const { client, calls } = fakePaseo()
  const { runtime, acquire } = fakeRuntime(client)
  const account = new ClaudeAccount(runtime, vi.fn())
  const lease = await acquire(signal)
  assert.equal(await account.login(new Guard(lease, signal)), 'authenticated')
  const left = new AbortController()
  left.abort()
  assert.throws(() => { account.forget(new Guard(lease, left.signal)) })
  // A request on another connection leaves this connection's read alone.
  forgetAccount(account, lease.generation + 1)
  assert.equal(await account.login(new Guard(lease, signal)), 'authenticated')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 1)
})

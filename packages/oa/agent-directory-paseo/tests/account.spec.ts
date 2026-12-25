/** The shared account read: one read per connection, joined while in progress, and never a stale answer. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { PaseoAccount } from '../src/account.ts'
import { ProviderFailure } from '../src/failure.ts'
import { Guard } from '../src/leases.ts'
import { fakePaseo, fakeRuntime, forgetAccount, scripted } from './fake-paseo.ts'

const signal = new AbortController().signal

test('a read replaced while it was awaited answers with the newer read', async () => {
  const { client, calls, state } = fakePaseo()
  const { runtime, acquire } = fakeRuntime(client)
  const account = new PaseoAccount(runtime, scripted, vi.fn())
  const lease = await acquire(signal)
  const old = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(old.promise)
  const reading = account.login(new Guard(lease, signal))
  const joined = account.login(new Guard(lease, signal))
  forgetAccount(account)
  state.diagnostic = 'signed-out'
  old.resolve({ diagnostic: 'authenticated' })
  assert.deepEqual(await Promise.all([reading, joined]), ['signed-out', 'signed-out'])
  assert.equal(account.known(lease.generation), 'signed-out')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 2)
})

test('a read that outlives its connection neither reads again on it nor changes the newer connection', async () => {
  const { client, calls, state } = fakePaseo()
  const { runtime, acquire, leases } = fakeRuntime(client)
  const account = new PaseoAccount(runtime, scripted, vi.fn())
  const notified = vi.fn()
  account.watch(notified)
  const first = await acquire(signal)
  const old = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(old.promise)
  const stale = account.login(new Guard(first, signal))
  leases[0]?.lost.abort()
  const second = await acquire(signal)
  state.diagnostic = 'signed-out'
  assert.equal(await account.login(new Guard(second, signal)), 'signed-out')
  old.resolve({ diagnostic: 'authenticated' })
  await assert.rejects(stale, (error: unknown) => error instanceof ProviderFailure && error.code === 'offline')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 2)
  assert.deepEqual([account.known(first.generation), account.known(second.generation)], [undefined, 'signed-out'])
  assert.equal(notified.mock.calls.length, 1)
})

test('a request that is no longer live cannot make its connection read the account again', async () => {
  const { client, calls } = fakePaseo()
  const { runtime, acquire } = fakeRuntime(client)
  const account = new PaseoAccount(runtime, scripted, vi.fn())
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

test('an account is asked about again, once at a time, and shown as before until it answers', async () => {
  const { client, calls, state } = fakePaseo()
  const { runtime, acquire } = fakeRuntime(client)
  const account = new PaseoAccount(runtime, scripted, vi.fn())
  const lease = await acquire(signal)
  account.recheck()
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 0)
  state.diagnostic = 'signed-out'
  assert.equal(await account.login(new Guard(lease, signal)), 'signed-out')
  const answer = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(answer.promise)
  account.recheck()
  account.recheck()
  assert.equal(account.known(lease.generation), 'signed-out')
  answer.resolve({ diagnostic: 'authenticated' })
  assert.equal(await account.login(new Guard(lease, signal)), 'authenticated')
  // Somebody may have signed out as well.
  state.diagnostic = 'signed-out'
  account.recheck()
  assert.equal(await account.login(new Guard(lease, signal)), 'signed-out')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 3)
})

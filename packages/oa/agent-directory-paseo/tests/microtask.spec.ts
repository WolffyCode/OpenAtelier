/**
 * Loss and cancellation at every microtask after an answer arrives. A check and the step it guards run in one
 * synchronous run, so no daemon call may start once the connection is lost or the caller has left, and nothing goes out
 * from a lost connection or to a caller who left, whichever microtask that happens at.
 */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { InstanceId, NativeId, NativeRef, Reservation } from '@openatelier/agent-contracts/host'
import type { MessageId, OperationId } from '@openatelier/agent-contracts/public'
import { PaseoAccount } from '../src/account.ts'
import { PaseoCatalog } from '../src/catalog.ts'
import { ProviderFailure } from '../src/failure.ts'
import { PaseoOptions } from '../src/options.ts'
import { PaseoSessions } from '../src/sessions.ts'
import { carriesNothing } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, hostId, noLaunches, providerSnapshot, scripted, scriptedKey } from './fake-paseo.ts'

const instance = brandString<InstanceId>('installation-1')
const agent: NativeRef = { provider: scriptedKey, instance, id: brandString<NativeId>('agent-1') }
const messageId = brandString<MessageId>('message-1')
const input = { operationId: brandString<OperationId>('operation-1'), prompt: [{ type: 'text' as const, text: 'hi' }] }
const reservation: Reservation = {
  resources: carriesNothing,
  proposedId: brandString<OaSessionId>('oa-1'),
  input: { operationId: brandString<OperationId>('operation-1'), hostId, agentId: scripted.id, cwd: '/work/project', modeId: 'default' },
}
/** Well past the deepest chain of awaits between an answer and the next call or the result. */
const microtasks = 48
const signedIn = 'authenticated'
const tick = () => new Promise(resolve => setImmediate(resolve))
/** A stream that goes quiet once its connection is lost waits this long before the test calls it silent. */
const quiet = 20

type Doubles = ReturnType<typeof setup>
type Held = 'getProvidersSnapshot' | 'openProject' | 'fetchAgent' | 'fetchAgentTimeline' | 'fetchAgents' | 'inspectProviderInstallation'

function setup() {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const caller = new AbortController()
  const account = new PaseoAccount(doubles.runtime, scripted, () => {})
  const flags = { isStale: false }
  const staleCalls: string[] = []
  const raw = new Map<string, (...args: unknown[]) => unknown>()
  // Every daemon call records whether it started after the connection was lost or the caller left.
  for (const [name, call] of Object.entries(paseo.calls)) {
    const original = call.getMockImplementation() as (...args: unknown[]) => unknown
    raw.set(name, original)
    const replace = call.mockImplementation.bind(call) as (impl: (...args: unknown[]) => unknown) => void
    replace((...args) => {
      if (flags.isStale) staleCalls.push(name)
      return original(...args)
    })
  }
  return {
    ...paseo, ...doubles, caller, account, flags, staleCalls, raw,
    sessions: new PaseoSessions(
      doubles.runtime, instance, scripted, new PaseoOptions(doubles.runtime, instance, scripted, noLaunches),
      { launches: noLaunches, report: () => {}, recheck: () => {}, claims: new Map() },
    ),
    catalog: new PaseoCatalog(doubles.runtime, scripted, account, () => {}),
  }
}

/** @param doubles The run.
 * @param held Call whose answer is held, then released before the loss.
 * @returns Releases the answer.
 */
function hold(doubles: Doubles, held: Held): () => void {
  const gate = Promise.withResolvers<undefined>()
  const call = doubles.calls[held]
  const replaceOnce = call.mockImplementationOnce.bind(call) as (impl: (...args: unknown[]) => unknown) => void
  // The held call went out before the loss, so its answer is not a stale call.
  const original = doubles.raw.get(held)!
  replaceOnce(async (...args) => {
    await gate.promise
    return original(...args)
  })
  return () => { gate.resolve(undefined) }
}

/** @param promise A result.
 * @returns Whether it had settled when this was called: a settled promise's reaction is queued ahead of the
 * already-resolved one it races.
 */
function settledNow(promise: Promise<unknown>): Promise<boolean> {
  const pending = {}
  return Promise.race([promise, Promise.resolve(pending)]).then(value => value !== pending, () => true)
}

/** @param result A request's result.
 * @returns Its public code, 'done' for a success.
 */
function codeOf(result: Promise<unknown>): Promise<string> {
  return result.then(() => 'done', (error: unknown) => {
    if (error instanceof ProviderFailure) return error.code
    return error instanceof Error && error.name === 'AbortError' ? 'cancelled' : `untyped ${String(error)}`
  })
}

/**
 * @param held Call whose answer arrives just before the loss.
 * @param start Starts the request under test.
 * @param arrange Prepares the daemon.
 * @param verify Checks the run afterwards.
 * @param isFinite Whether the request ends on its own, so it must settle with a public result.
 */
async function sweep(
  held: Held, start: (doubles: Doubles) => Promise<unknown>, arrange: (doubles: Doubles) => void = () => {},
  verify: (doubles: Doubles) => void = () => {}, isFinite = true,
) {
  for (const way of ['lost', 'cancelled'] as const) {
    for (let delay = 0; delay <= microtasks; delay++) {
      const doubles = setup()
      doubles.state.agents = [agentSnapshot()]
      arrange(doubles)
      const release = hold(doubles, held)
      const running = start(doubles)
      const result = codeOf(running)
      await tick()
      release()
      for (let step = 0; step < delay; step++) await Promise.resolve()
      doubles.flags.isStale = true
      // No second connection: whatever the request does after the loss, it does on the old one.
      doubles.failures.push(new Error('daemon gone'))
      if (way === 'lost') doubles.leases[0]!.lost.abort()
      else doubles.caller.abort()
      const ended = await Promise.race([result, new Promise(resolve => setTimeout(() => { resolve('silent') }, quiet))])
      const trace = `${held} ${way} after ${String(delay)} microtasks: ${String(ended)}`
      assert.deepEqual(doubles.staleCalls, [], trace)
      if (isFinite) {
        // A request answered before the loss keeps its answer; any other reports the loss or the cancellation.
        assert.ok(['done', way === 'lost' ? 'offline' : 'cancelled'].includes(String(ended)), trace)
      }
      verify(doubles)
    }
  }
}

test('a refresh never asks a lost connection, or for a caller that left, once its snapshot is back', async () => {
  await sweep('getProvidersSnapshot', ({ catalog, caller }) => catalog.refresh({ hostId }, caller.signal), () => {}, ({ probes }) => {
    // A refresh that never went out records no probe; one that did is protected until it ends.
    const started = probes.filter(([, , phase]) => phase === 'start').map(([key]) => key)
    assert.deepEqual(probes.filter(([, , phase]) => phase === 'finish').map(([key]) => key), started)
  })
})

test('creation never asks a lost connection, or for a caller that left, at any step', async () => {
  await sweep('getProvidersSnapshot', ({ sessions, caller }) => sessions.create(reservation, caller.signal))
  await sweep('openProject', ({ sessions, caller }) => sessions.create(reservation, caller.signal))
})

test('delivery never asks a lost connection, or for a caller that left, at any step', async () => {
  await sweep('fetchAgent', ({ sessions, caller }) => sessions.send(agent, input, messageId, caller.signal))
  // A retry of the running turn's own message looks the turn up before it sends.
  await sweep('fetchAgentTimeline', ({ sessions, caller }) => sessions.send(agent, input, messageId, caller.signal), ({ state }) => {
    state.agents = [agentSnapshot({ status: 'running' })]
    state.turns.set('agent-1', [{ item: { type: 'user_message', text: 'hi', messageId: 'message-1' } }])
  })
})

test('the Session view never pages on a lost connection, or for a reader that left', async () => {
  await sweep('fetchAgents', async ({ sessions, caller }) => {
    const frames = sessions.follow(caller.signal)[Symbol.asyncIterator]()
    await frames.next()
  }, ({ state }) => {
    state.pageLimit = 1
    state.agents = [agentSnapshot(), agentSnapshot({ id: 'agent-2' }), agentSnapshot({ id: 'agent-3' })]
  }, () => {}, false)
})

test('an agent created before its connection was lost is reported as created', async () => {
  const doubles = setup()
  const created = Promise.withResolvers<undefined>()
  const create = doubles.calls.createAgent.getMockImplementation()!
  doubles.calls.createAgent.mockImplementationOnce(async (request) => {
    await created.promise
    return create(request)
  })
  const creating = doubles.sessions.create(reservation, doubles.caller.signal)
  await tick()
  assert.equal(doubles.calls.createAgent.mock.calls.length, 1)
  doubles.leases[0]!.lost.abort()
  created.resolve(undefined)
  assert.equal((await creating).claimedId, 'oa-1')
})

test('a catalog frame goes out only while its connection holds and its reader waits, whichever microtask the loss comes at', async () => {
  const reached = new Set<string>()
  for (const way of ['lost', 'cancelled'] as const) {
    for (let delay = 0; delay <= microtasks; delay++) {
      const doubles = setup()
      const answer = Promise.withResolvers<{ diagnostic: string }>()
      doubles.calls.getProviderDiagnostic.mockReturnValueOnce(answer.promise)
      const frames = doubles.catalog.follow({ hostId, cwd: '/work/project' }, doubles.caller.signal)
      // Loading, then the installation while the account is checked.
      await frames.next()
      await frames.next()
      const account = frames.next()
      await tick()
      answer.resolve({ diagnostic: signedIn })
      for (let step = 0; step < delay; step++) await Promise.resolve()
      const wasOut = settledNow(account)
      doubles.failures.push(new Error('daemon gone'))
      if (way === 'lost') doubles.leases[0]!.lost.abort()
      else doubles.caller.abort()
      const result = await account
      const trace = `${way} after ${String(delay)} microtasks`
      reached.add(`${way} ${String(await wasOut)}`)
      if (await wasOut) {
        assert.ok(!result.done && result.value.kind === 'upsert' && result.value.entry.login === 'authenticated', trace)
      } else if (way === 'lost') {
        // What the lost connection read goes nowhere; the reader learns the daemon is out of reach.
        assert.ok(!result.done && result.value.kind === 'upsert' && result.value.entry.availability === 'unreachable', trace)
      } else {
        assert.equal(result.done, true, trace)
      }
      doubles.caller.abort()
      await frames.return?.()
    }
  }
  // The sweep reaches a loss both before and after the frame went out.
  assert.equal(reached.size, 4)
}, 60_000)

test('a Session frame goes out only while its connection holds and its reader waits, whichever microtask the loss comes at', async () => {
  const reached = new Set<string>()
  for (const frame of ['baseline', 'upsert'] as const) {
    for (const way of ['lost', 'cancelled'] as const) {
      for (let delay = 0; delay <= microtasks; delay++) {
        const doubles = setup()
        doubles.state.pageLimit = 1
        doubles.state.agents = [agentSnapshot(), agentSnapshot({ id: 'agent-2' })]
        const frames = doubles.sessions.follow(doubles.caller.signal)
        let release = () => {}
        if (frame === 'baseline') release = hold(doubles, 'fetchAgents')
        else await frames.next()
        const next = frames.next()
        await tick()
        release()
        if (frame === 'upsert') {
          doubles.publish({ kind: 'upsert', agent: agentSnapshot({ title: 'renamed', updatedAt: '2026-12-15T00:00:09.000Z' }) })
        }
        for (let step = 0; step < delay; step++) await Promise.resolve()
        const wasOut = settledNow(next)
        doubles.failures.push(new Error('daemon gone'))
        if (way === 'lost') doubles.leases[0]!.lost.abort()
        else doubles.caller.abort()
        const result = await Promise.race([next, new Promise(resolve => setTimeout(() => { resolve('silent') }, quiet))])
        const trace = `${frame} ${way} after ${String(delay)} microtasks`
        const isFrame = typeof result === 'object' && result !== null && 'done' in result && result.done === false
        // A frame the reader got went out before the loss; after it, the lost connection says nothing more.
        assert.equal(isFrame, await wasOut, trace)
        reached.add(`${frame} ${way} ${String(isFrame)}`)
        // A stream waiting for the daemon to come back ends with its signal, as the directory ends it.
        doubles.caller.abort()
        await frames.return?.()
      }
    }
  }
  assert.equal(reached.size, 8)
}, 60_000)

test('a reader who leaves while the daemon is out of reach is told nothing more, whichever microtask it leaves at', async () => {
  const reached = new Set<boolean>()
  for (let delay = 0; delay <= microtasks; delay++) {
    const doubles = setup()
    doubles.failures.push(new Error('daemon gone'))
    const frames = doubles.catalog.follow({ hostId }, doubles.caller.signal)
    const first = frames.next()
    for (let step = 0; step < delay; step++) await Promise.resolve()
    const wasOut = settledNow(first)
    doubles.caller.abort()
    const result = await first
    reached.add(await wasOut)
    const trace = `after ${String(delay)} microtasks`
    if (await wasOut) {
      assert.ok(!result.done && result.value.kind === 'baseline' && result.value.entries[0]!.availability === 'unreachable', trace)
    } else {
      assert.equal(result.done, true, trace)
    }
  }
  assert.equal(reached.size, 2)
})

test('a stream failure goes out only while its connection holds and its reader waits, whichever microtask the loss comes at', async () => {
  const reached = new Set<string>()
  for (const way of ['lost', 'cancelled'] as const) {
    for (let delay = 0; delay <= microtasks; delay++) {
      const doubles = setup()
      doubles.state.snapshotFailure = new Error('snapshot failed')
      const release = hold(doubles, 'getProvidersSnapshot')
      const frames = doubles.catalog.follow({ hostId }, doubles.caller.signal)
      const first = frames.next()
      await tick()
      release()
      for (let step = 0; step < delay; step++) await Promise.resolve()
      const wasOut = settledNow(first)
      doubles.failures.push(new Error('daemon gone'))
      if (way === 'lost') doubles.leases[0]!.lost.abort()
      else doubles.caller.abort()
      const [result] = await Promise.allSettled([first])
      const trace = `${way} after ${String(delay)} microtasks`
      reached.add(`${way} ${String(await wasOut)}`)
      if (await wasOut) {
        assert.ok(result.status === 'rejected' && result.reason instanceof Error && result.reason.message === 'snapshot failed', trace)
      } else if (way === 'lost') {
        const frame = result.status === 'fulfilled' && !result.value.done ? result.value.value : undefined
        assert.equal(frame?.kind === 'baseline' && frame.entries[0]!.availability, 'unreachable', trace)
      } else {
        assert.ok(result.status === 'fulfilled' && result.value.done, trace)
      }
      doubles.caller.abort()
      await frames.return?.()
    }
  }
  assert.equal(reached.size, 4)
}, 60_000)

test('a refusal goes out only if it settles before the loss or the cancellation; after it, the request reports that', async () => {
  const reached = new Set<string>()
  for (const way of ['lost', 'cancelled'] as const) {
    for (let delay = 0; delay <= microtasks; delay++) {
      const doubles = setup()
      // The daemon has no such agent, so the delivery is refused before anything is written.
      const release = hold(doubles, 'fetchAgent')
      const running = doubles.sessions.send(agent, input, messageId, doubles.caller.signal)
      const result = codeOf(running)
      await tick()
      release()
      for (let step = 0; step < delay; step++) await Promise.resolve()
      const wasOut = settledNow(running)
      if (way === 'lost') doubles.leases[0]!.lost.abort()
      else doubles.caller.abort()
      const code = await result
      reached.add(`${way} ${String(await wasOut)}`)
      const expected = way === 'lost' ? 'offline' : 'cancelled'
      assert.equal(code, (await wasOut) ? 'not-found' : expected, `${way} after ${String(delay)} microtasks`)
    }
  }
  assert.equal(reached.size, 4)
}, 60_000)

test('a check that a re-enabled source overtook is not handed out, whichever microtask the source comes back at', async () => {
  const reached = new Set<boolean>()
  for (let delay = 0; delay <= microtasks; delay++) {
    const doubles = setup()
    const release = hold(doubles, 'inspectProviderInstallation')
    const frames = doubles.catalog.follow({ hostId, cwd: '/work/project' }, doubles.caller.signal)
    await frames.next()
    const installed = frames.next()
    await tick()
    release()
    for (let step = 0; step < delay; step++) await Promise.resolve()
    const wasOut = settledNow(installed)
    // The source is disabled and enabled again with another version installed, which asks for a new check.
    doubles.state.installation = { inspection: { status: 'installed', version: '2.1.400' } }
    doubles.push([providerSnapshot({ enabled: false })], '/work/project', '2026-12-16T00:00:00.001Z')
    doubles.push([providerSnapshot()], '/work/project', '2026-12-16T00:00:00.002Z')
    const result = await installed
    reached.add(await wasOut)
    const entry = !result.done && result.value.kind === 'upsert' ? result.value.entry : undefined
    const trace = `after ${String(delay)} microtasks: ${JSON.stringify(entry)}`
    // A frame from the overtaken check went out before the source came back; any later one comes from the new check.
    if (entry?.availability === 'ready') assert.equal(entry.version, (await wasOut) ? '2.1.326' : '2.1.400', trace)
    doubles.caller.abort()
    await frames.return?.()
  }
  assert.equal(reached.size, 2)
}, 60_000)

/**
 * Loss and cancellation at every microtask after an answer arrives. A check and the step it guards run in one
 * synchronous run, so no daemon call may start once the connection is lost or the caller has left, whichever microtask
 * that happens at.
 */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { InstanceId, NativeId, NativeRef, Reservation } from '@openatelier/agent-contracts/host'
import type { MessageId, OperationId } from '@openatelier/agent-contracts/public'
import { ClaudeAccount } from '../src/account.ts'
import { ClaudeCatalog, claudeCodeId } from '../src/catalog.ts'
import { Guard } from '../src/leases.ts'
import { ClaudeSessions, paseoProvider } from '../src/sessions.ts'
import { agentSnapshot, diagnosticOf, fakePaseo, fakeRuntime, hostId } from './fake-paseo.ts'

const instance = brandString<InstanceId>('installation-1')
const agent: NativeRef = { provider: paseoProvider, instance, id: brandString<NativeId>('agent-1') }
const messageId = brandString<MessageId>('message-1')
const input = { operationId: brandString<OperationId>('operation-1'), prompt: [{ type: 'text' as const, text: 'hi' }] }
const reservation: Reservation = {
  proposedId: brandString<OaSessionId>('oa-1'),
  input: { operationId: brandString<OperationId>('operation-1'), hostId, agentId: claudeCodeId, cwd: '/work/project', modeId: 'default' },
}
/** Past the deepest chain of awaits between an answer and the next call. */
const microtasks = 24

type Doubles = ReturnType<typeof setup>
type Held = 'getProvidersSnapshot' | 'openProject' | 'fetchAgent' | 'fetchAgentTimeline' | 'fetchAgents'

function setup() {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const caller = new AbortController()
  const account = new ClaudeAccount(doubles.runtime, () => {})
  const flags = { isStale: false }
  const staleCalls: string[] = []
  const raw = new Map<string, (...args: unknown[]) => unknown>()
  // Every daemon call records whether it started after the connection was lost or the caller left.
  for (const [name, call] of Object.entries(paseo.calls)) {
    const original = call.getMockImplementation() as (...args: unknown[]) => unknown
    raw.set(name, original)
    ;(call as unknown as { mockImplementation(impl: (...args: unknown[]) => unknown): void }).mockImplementation((...args) => {
      if (flags.isStale) staleCalls.push(name)
      return original(...args)
    })
  }
  return {
    ...paseo, ...doubles, caller, account, flags, staleCalls, raw,
    sessions: new ClaudeSessions(doubles.runtime, instance, account),
    catalog: new ClaudeCatalog(doubles.runtime, account, () => {}),
  }
}

/** @param doubles The run.
 * @param held Call whose answer is held, then released before the loss.
 * @returns Releases the answer.
 */
function hold(doubles: Doubles, held: Held): () => void {
  const gate = Promise.withResolvers<undefined>()
  const call = doubles.calls[held] as unknown as { mockImplementationOnce(impl: (...args: unknown[]) => unknown): void }
  // The held call went out before the loss, so its answer is not a stale call.
  const original = doubles.raw.get(held)!
  call.mockImplementationOnce(async (...args) => {
    await gate.promise
    return original(...args)
  })
  return () => { gate.resolve(undefined) }
}

/**
 * @param held Call whose answer arrives just before the loss.
 * @param start Starts the request under test.
 * @param arrange Prepares the daemon.
 */
async function sweep(
  held: Held, start: (doubles: Doubles) => Promise<unknown>, arrange: (doubles: Doubles) => void = () => {},
  verify: (doubles: Doubles) => void = () => {},
) {
  for (const way of ['lost', 'cancelled'] as const) {
    for (let delay = 0; delay <= microtasks; delay++) {
      const doubles = setup()
      doubles.state.agents = [agentSnapshot()]
      arrange(doubles)
      const release = hold(doubles, held)
      const running = start(doubles).catch(() => {})
      await new Promise(resolve => setImmediate(resolve))
      release()
      for (let tick = 0; tick < delay; tick++) await Promise.resolve()
      doubles.flags.isStale = true
      // No second connection: whatever the request does after the loss, it does on the old one.
      doubles.failures.push(new Error('daemon gone'))
      if (way === 'lost') doubles.leases[0]!.lost.abort()
      else doubles.caller.abort()
      await Promise.race([running, new Promise(resolve => setTimeout(resolve, 20))])
      assert.deepEqual(doubles.staleCalls, [], `${held} ${way} after ${String(delay)} microtasks`)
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
  })
})

test('a write waits for an account read started after its last check, at whichever microtask the refresh comes', async () => {
  for (const write of ['create', 'send'] as const) {
    for (let delay = 0; delay <= microtasks; delay++) {
      const doubles = setup()
      const { account, calls, state, sessions, caller, acquire } = doubles
      state.agents = [agentSnapshot()]
      const release = hold(doubles, write === 'create' ? 'openProject' : 'fetchAgent')
      const running = write === 'create'
        ? sessions.create(reservation, caller.signal)
        : sessions.send(agent, input, messageId, caller.signal)
      const outcome = running.then(() => 'done', (error: unknown) => (error as { code?: string }).code)
      await new Promise(resolve => setImmediate(resolve))
      release()
      for (let tick = 0; tick < delay; tick++) await Promise.resolve()
      // A refresh starts a new account read, which will find the account signed out.
      const writes = () => calls.createAgent.mock.calls.length + calls.sendAgentMessage.mock.calls.length
      const before = writes()
      const answer = Promise.withResolvers<{ diagnostic: string }>()
      calls.getProviderDiagnostic.mockReturnValueOnce(answer.promise)
      account.forget()
      const newer = account.read(new Guard(await acquire(caller.signal), caller.signal))
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(writes(), before, `${write}: nothing is written while the newer read is checking (${String(delay)})`)
      answer.resolve({ diagnostic: diagnosticOf('{"loggedIn":false}') })
      await newer
      const result = await outcome
      assert.ok(before === 1 ? result === 'done' : result === 'login-required', `${write} after ${String(delay)}: ${String(result)}`)
    }
  }
})

test('an agent created while the account was found signed out, or after the connection was lost, offers no sending', async () => {
  for (const turn of ['signed out', 'lost'] as const) {
    const doubles = setup()
    const { account, calls, sessions, caller, leases, state } = doubles
    const created = Promise.withResolvers<undefined>()
    const create = calls.createAgent.getMockImplementation()!
    calls.createAgent.mockImplementationOnce(async (request) => {
      await created.promise
      return create(request)
    })
    const creating = sessions.create(reservation, caller.signal)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls.createAgent.mock.calls.length, 1)
    if (turn === 'signed out') {
      state.diagnostic = diagnosticOf('{"loggedIn":false}')
      account.forget()
      assert.equal((await account.read(new Guard(await doubles.acquire(caller.signal), caller.signal))).take().login, 'required')
    } else {
      leases[0]!.lost.abort()
    }
    created.resolve(undefined)
    const session = await creating
    // The agent and its claim on the reserved id are kept; only today's permissions are withheld.
    assert.deepEqual([session.claimedId, session.actions], ['oa-1', []], turn)
  }
})

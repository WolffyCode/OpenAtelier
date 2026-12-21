/**
 * Deterministic interleavings of delivery and account reads. Every daemon call suspends at a gate the scheduler
 * settles. A schedule follows a default order (settle the oldest gate, end the turn once nothing is held, start the
 * next message, release held gates last) and deviates from it at most a fixed number of times: hold a gate until the end, lose its
 * answer in transit, lose the connection, or start the next message early. Every schedule within that bound is run
 * once, depth first, and checked for the invariants below.
 */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { MessageId, OperationId } from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import { PaseoAccount } from '../src/account.ts'
import type { PaseoClient } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { PaseoOptions } from '../src/options.ts'
import { PaseoSessions } from '../src/sessions.ts'
import { agentSnapshot, fakePaseo, noLaunches, scripted, scriptedKey, turnPage } from './fake-paseo.ts'

const instance = brandString<InstanceId>('installation-1')
const agent: NativeRef = { provider: scriptedKey, instance, id: brandString<NativeId>('agent-1') }
const signal = new AbortController().signal
const signedIn = 'authenticated'
const signedOut = 'required'

type Call = 'agent' | 'turn' | 'diagnostic' | 'send'
type Outcome = 'answer' | 'drop' | 'lose'

interface Gate {
  readonly call: Call
  readonly generation: number
  isHeld: boolean
  settle(outcome: Outcome): void
}

interface Options {
  /** Message ids in the order they are sent. A repeated id is a retry. */
  readonly messages: readonly string[]
  /** Account per connection generation. */
  readonly logins: readonly [string, string]
  /** The first delivery loses its answer in transit without counting as a deviation. */
  readonly dropsFirstDelivery: boolean
  readonly canDrop: boolean
  readonly canLose: boolean
  readonly deviations: number
}

/** One run of the provider against gated daemon calls. */
function world(options: Options) {
  const paseo = fakePaseo()
  const daemon = { status: 'idle' as 'idle' | 'running', turn: undefined as string | undefined }
  const receipts = new Set<string>()
  // Deliveries the daemon answered as taken, per message.
  const answered = new Map<string, number>()
  const interrupts: string[] = []
  const staleCalls: string[] = []
  const gates: Gate[] = []
  const lost = [new AbortController(), new AbortController()]
  let generation = 1
  let isFirstDelivery = true
  const loseConnection = () => {
    lost[generation - 1]?.abort()
    generation++
  }
  const deliver = (messageId: string) => {
    if (receipts.has(messageId)) {
      return
    }
    // Paseo would interrupt the running turn: two messages own the agent at once.
    if (daemon.status === 'running') {
      interrupts.push(`${messageId} over ${String(daemon.turn)}`)
    }
    receipts.add(messageId)
    daemon.status = 'running'
    daemon.turn = messageId
  }
  const clientOf = (owner: number): PaseoClient => {
    const gate = <T>(call: Call, answer: () => T, effect?: () => void, onAnswered?: () => void) => {
      if (lost[owner - 1]?.signal.aborted) {
        staleCalls.push(`${call}@${String(owner)}`)
      }
      return new Promise<T>((resolve, reject) => {
        gates.push({
          call, generation: owner, isHeld: false,
          settle: (outcome) => {
            if (outcome === 'lose') {
              loseConnection()
              reject(new Error('socket closed'))
              return
            }
            effect?.()
            if (outcome === 'drop') {
              reject(new Error('socket closed'))
              return
            }
            onAnswered?.()
            resolve(answer())
          },
        })
      })
    }
    return {
      ...paseo.client,
      fetchAgent: () => gate('agent', () => ({ agent: agentSnapshot({ status: daemon.status }) })),
      fetchAgentTimeline: () => gate('turn', () => turnPage(
        daemon.turn === undefined ? [] : [{ item: { type: 'user_message', text: daemon.turn, messageId: daemon.turn } }],
      )),
      getProviderDiagnostic: () => gate('diagnostic', () => ({ diagnostic: options.logins[owner - 1] ?? '' })),
      sendAgentMessage: (_agentId, _text, { messageId }) => gate('send', () => ({}), () => { deliver(messageId) }, () => {
        answered.set(messageId, (answered.get(messageId) ?? 0) + 1)
      }),
    }
  }
  const clients = [clientOf(1), clientOf(2)]
  const runtime: Runtime<PaseoClient> = {
    installationId: 'installation-1',
    acquire: async (): Promise<Lease<PaseoClient>> => ({
      generation, client: clients[generation - 1]!, lost: lost[generation - 1]!.signal, release: () => {},
    }),
    observe: vi.fn(), recordProbe: () => {}, inspect: vi.fn(), freeze: vi.fn(), thaw: vi.fn(), stop: vi.fn(),
  }
  const account = new PaseoAccount(runtime, scripted, () => {})
  const sessions = new PaseoSessions(
    runtime, instance, scripted, account, new PaseoOptions(runtime, instance, scripted, noLaunches),
    { launches: noLaunches, report: () => {} },
  )
  return {
    gates, receipts, answered, interrupts, staleCalls, account, sessions, daemon,
    generation: () => generation,
    loseConnection,
    /** @param gate Gate to settle. The first delivery may be forced to lose its answer. */
    settle: (gate: Gate, outcome: Outcome) => {
      gates.splice(gates.indexOf(gate), 1)
      const isForcedDrop = options.dropsFirstDelivery && isFirstDelivery && gate.call === 'send' && outcome === 'answer'
      if (gate.call === 'send') {
        isFirstDelivery = false
      }
      gate.settle(isForcedDrop ? 'drop' : outcome)
    },
  }
}

type World = ReturnType<typeof world>
type Action = () => void | Promise<void>

const flush = () => new Promise(resolve => setImmediate(resolve))
/** Microtasks between an answer and a loss: the depths at which a request resumes and makes its next call. */
const resumeDelays = [1, 3, 6, 10, 15]
const publicCodes = new Set(['accepted', 'busy', 'offline', 'login-required', 'not-found', 'unknown-result', 'conflict'])

/** @returns The default action first, then the deviations available now. */
function actions(run: World, options: Options, started: { count: number; start(): void }, hasLost: () => boolean): Action[] {
  const free = run.gates.find(gate => !gate.isHeld)
  const held = run.gates.find(gate => gate.isHeld)
  const canStart = started.count < options.messages.length
  const canLoseNow = options.canLose && !hasLost()
  const target = free ?? held
  // A turn ends by default once nothing is pending, but not while a held gate may still land in it.
  const isTurnOver = run.daemon.status === 'running' && !held
  let primary: Action | undefined
  if (free) {
    primary = () => { run.settle(free, 'answer') }
  } else if (isTurnOver) {
    primary = () => { run.daemon.status = 'idle' }
  } else if (canStart) {
    primary = () => { started.start() }
  } else if (held) {
    primary = () => { run.settle(held, 'answer') }
  } else if (run.daemon.status === 'running') {
    primary = () => { run.daemon.status = 'idle' }
  }
  if (!primary) {
    return []
  }
  const deviations: Action[] = []
  if (free) {
    deviations.push(() => { free.isHeld = true })
  }
  if (target && options.canDrop && target.call === 'send') {
    deviations.push(() => { run.settle(target, 'drop') })
  }
  if (target && canLoseNow && target.generation === run.generation()) {
    deviations.push(() => { run.settle(target, 'lose') })
  }
  if (canLoseNow) {
    deviations.push(() => { run.loseConnection() })
  }
  // The answer arrives and the connection is lost a few microtasks later, while the request resumes.
  if (target && canLoseNow && target.generation === run.generation()) {
    for (const delay of resumeDelays) {
      deviations.push(async () => {
        run.settle(target, 'answer')
        for (let tick = 0; tick < delay; tick++) await Promise.resolve()
        run.loseConnection()
      })
    }
  }
  const isStartDefault = !free && !isTurnOver
  if (canStart && !isStartDefault) {
    deviations.push(() => { started.start() })
  }
  return [primary, ...deviations]
}

interface Outcomes {
  readonly widths: number[]
  readonly results: (string | undefined)[]
}

/** @param options What may happen.
 * @param prefix Choices to make first; later steps take the default.
 * @returns The width of every step and each message's result, after checking the invariants.
 */
async function execute(options: Options, prefix: readonly number[]): Promise<Outcomes> {
  const run = world(options)
  const results: (string | undefined)[] = options.messages.map(() => undefined)
  const sends: Promise<void>[] = []
  // Send indexes in the order they finished.
  const finished: number[] = []
  const started = {
    count: 0,
    start() {
      const index = this.count++
      const id = options.messages[index]!
      const input = { operationId: brandString<OperationId>(`operation-${id}`), prompt: [{ type: 'text' as const, text: id }] }
      sends.push(run.sessions.send(agent, input, brandString<MessageId>(id), signal).then(
        (receipt) => { results[index] = receipt.status },
        (error: unknown) => { results[index] = error instanceof ProviderFailure ? error.code : `untyped ${String(error)}` },
      ).finally(() => { finished.push(index) }))
    },
  }
  let lostAt: { readonly known: string | undefined } | undefined
  let newer: string | undefined
  const widths: number[] = []
  for (let step = 0; ; step++) {
    const available = actions(run, options, started, () => lostAt !== undefined)
    if (available.length === 0) {
      break
    }
    widths.push(available.length)
    const before = run.generation()
    await available[prefix[step] ?? 0]!()
    if (run.generation() !== before) {
      lostAt = { known: run.account.known(before) }
    }
    await flush()
    const trace = JSON.stringify({ prefix: prefix.slice(0, step + 1) })
    if (lostAt) {
      // A lost connection only ever loses what it showed. The newer connection keeps what it read.
      assert.ok([undefined, lostAt.known].includes(run.account.known(1)), `a lost connection publishes nothing new: ${trace}`)
      newer ??= run.account.known(2)
      if (newer !== undefined) {
        assert.equal(run.account.known(2), newer, `the newer account stays what it read: ${trace}`)
      }
    }
    assert.ok(step < 200, 'a schedule ran away')
  }
  await Promise.all(sends)
  const trace = JSON.stringify({ prefix, results })
  assert.deepEqual(run.interrupts, [], `at most one message owns the agent: ${trace}`)
  assert.deepEqual(run.staleCalls, [], `nothing is asked of a lost connection: ${trace}`)
  for (const [index, result] of results.entries()) {
    assert.ok(result !== undefined && publicCodes.has(result), `every send ends in a public category: ${trace}`)
    if (result === 'accepted') {
      assert.ok(run.receipts.has(options.messages[index]!), `accepted means the daemon took it: ${trace}`)
    }
  }
  for (const message of new Set(options.messages)) {
    const accepted = results.filter((result, index) => result === 'accepted' && options.messages[index] === message).length
    assert.equal(accepted, run.answered.get(message) ?? 0, `every delivery the daemon answered is reported accepted: ${message} ${trace}`)
  }
  // A claim outlives the sends only for a message with an unknown outcome that no later acceptance settled.
  const claims = run.sessions['claims']
  for (const claim of claims.values()) {
    const outcomes = finished.filter(index => options.messages[index] === claim.messageId).map(index => results[index])
    const isStillUnknown = outcomes.lastIndexOf('unknown-result') > outcomes.lastIndexOf('accepted')
    assert.ok(isStillUnknown, `only an unknown outcome keeps the claim: ${claim.messageId} ${trace}`)
  }
  return { widths, results }
}

/** @returns How many schedules ran, and how many of them each message's results took. */
async function enumerate(options: Options): Promise<{ count: number; results: Set<string> }> {
  let count = 0
  const results = new Set<string>()
  const explore = async (prefix: number[], budget: number): Promise<void> => {
    const outcome = await execute(options, prefix)
    count++
    results.add(outcome.results.join(','))
    if (budget === 0) {
      return
    }
    for (let step = prefix.length; step < outcome.widths.length; step++) {
      for (let choice = 1; choice < outcome.widths[step]!; choice++) {
        await explore([...prefix, ...Array<number>(step - prefix.length).fill(0), choice], budget - 1)
      }
    }
  }
  await explore([], options.deviations)
  return { count, results }
}

/** Schedules run per order: every schedule within two deviations. A change in what the enumeration reaches shows here. */
const oneConnectionCounts = [195, 191, 204]
const acrossCounts = [620, 723]
const deliveryOrders = [['P', 'Q', 'P', 'R'], ['P', 'P', 'Q', 'R'], ['P', 'Q', 'R', 'P']]

test('three messages on one connection: a lost answer, held gates and early starts never let two messages own the agent', async () => {
  const counts: number[] = []
  for (const messages of deliveryOrders) {
    const { count, results } = await enumerate({
      messages, logins: [signedIn, signedIn], dropsFirstDelivery: true, canDrop: true, canLose: false, deviations: 2,
    })
    counts.push(count)
    // The schedules reach both a refused and an accepted new message.
    assert.ok([...results].some(result => result.includes('busy')) && [...results].some(result => result.includes('accepted')))
  }
  assert.deepEqual(counts, oneConnectionCounts)
}, 120_000)

test('three messages across a lost connection: an older connection never reads again nor changes the newer account', async () => {
  const counts: number[] = []
  for (const messages of [['P', 'Q', 'R'], ['P', 'P', 'Q']]) {
    const { count, results } = await enumerate({
      messages, logins: [signedIn, signedOut], dropsFirstDelivery: false, canDrop: false, canLose: true, deviations: 2,
    })
    counts.push(count)
    assert.ok([...results].some(result => result.includes('login-required')) && [...results].some(result => result.includes('offline')))
  }
  assert.deepEqual(counts, acrossCounts)
}, 120_000)

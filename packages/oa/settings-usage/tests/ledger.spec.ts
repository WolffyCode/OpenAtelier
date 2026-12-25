import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ModelCall } from '@openatelier/agent-contracts/host'
import { expect, it, onTestFinished } from 'vitest'
import { Ledger, quarterMs, type Slot } from '../src/host/ledger.ts'

const claude = { cli: 'claude-code', house: 'relay.example', name: 'Relay' }
const rate = { input: 10, cacheRead: 1, cacheWrite: 12.5, output: 50 }
const noon = Date.parse('2026-12-24T12:00:00Z')
const call = (key: string, tokens: Partial<ModelCall> = {}): ModelCall => ({
  key, at: noon, modelId: 'm', input: 1, cacheRead: 2, cacheWrite: 3, output: 4, ...tokens,
})
const sum = (slots: Iterable<Slot>) => [...slots].reduce((total, slot) => ({
  calls: total.calls + slot.calls, input: total.input + slot.input, output: total.output + slot.output,
  cost: total.cost + slot.cost, unpriced: total.unpriced + slot.unpriced,
}), { calls: 0, input: 0, output: 0, cost: 0, unpriced: 0 })

function setup() {
  const folder = mkdtempSync(join(tmpdir(), 'oa-ledger-'))
  onTestFinished(() => { rmSync(folder, { recursive: true }) })
  const path = join(folder, 'oa', 'usage.sqlite')
  let ledger = new Ledger(path)
  onTestFinished(() => { ledger.close() })
  const write = (session: string, calls: readonly ModelCall[], price?: typeof rate, house = claude) => {
    ledger.write({ session, segment: session, calls: calls.map(one => ({ call: one, house, rate: price })), reading: { mark: 'k', seen: 1 } })
  }
  const reopen = () => {
    ledger.close()
    return ledger = new Ledger(path)
  }
  return { path, write, reopen, get ledger() { return ledger } }
}

it('counts a call that is read again once, with its newest numbers', () => {
  const at = setup()
  at.write('s', [call('a'), call('b')], rate)
  at.write('s', [call('a'), call('b', { output: 10 })], { ...rate, output: 1 })
  // The price that was agreed first stays.
  const cost = (2 * (10 + 2 + 37.5) + 14 * 50) / 1e6
  const { cost: counted, ...rest } = sum(at.ledger.slots())
  expect(rest).toEqual({ calls: 2, input: 2, output: 14, unpriced: 0 })
  expect(counted).toBeCloseTo(cost, 12)
  expect(sum(at.reopen().slots())).toEqual({ ...rest, cost: counted })
  expect(statSync(at.path).mode & 0o077).toBe(0)
})

it('leaves a call with the conversation it was first read in', () => {
  const at = setup()
  at.write('first', [call('a')])
  at.write('copy', [call('a', { at: noon + quarterMs }), call('b')])
  expect([...at.ledger.slots()].map(({ session, calls }) => [session, calls])).toEqual([['first', 1], ['copy', 1]])
})

it('keeps the calls of two CLIs apart, and puts each in its quarter of an hour', () => {
  const at = setup()
  at.write('s', [call('a'), call('b', { at: noon + quarterMs })])
  at.write('t', [call('a')], undefined, { cli: 'codex', house: 'relay.example', name: 'Relay' })
  expect([...at.ledger.slots()].map(({ quarter }) => quarter - noon / quarterMs)).toEqual([0, 1, 0])
})

it('prices calls that had no price once there is one, and never those that had', () => {
  const at = setup()
  at.write('s', [call('a')], rate)
  at.write('s', [call('b'), call('c', { modelId: 'other' })])
  const [first] = at.ledger.unpriced()
  expect(at.ledger.unpriced()).toHaveLength(2)
  at.ledger.price(first!, () => ({ input: 1e6, cacheRead: 0, cacheWrite: 0, output: 0 }))
  const known = (10 + 2 + 37.5 + 200) / 1e6
  for (const slots of [at.ledger.slots(), at.reopen().slots()]) {
    const { cost, unpriced } = sum(slots)
    expect(cost).toBeCloseTo(known + 1, 9)
    expect(unpriced).toBe(10)
  }
  expect(at.ledger.unpriced()).toEqual([{ house: 1, modelId: 'other' }])
})

it('writes the calls and how far they were read together or not at all', () => {
  const at = setup()
  at.write('s', [call('a')])
  const broken = { ...call('b'), input: 0.5 }
  expect(() => { at.write('new', [call('c'), broken], undefined, { ...claude, house: 'new' }) }).toThrow()
  expect(at.ledger.reading('new')).toBeUndefined()
  expect(sum(at.ledger.slots())).toMatchObject({ calls: 1 })
  // What was made up for it is made anew.
  at.write('new', [call('c')], undefined, { ...claude, house: 'new' })
  expect([...at.reopen().slots()].map(({ session, house }) => [session, at.ledger.houses.get(house)?.house])).toEqual([['s', 'relay.example'], ['new', 'new']])
})

it('keeps readings, notes and the newest name of a provider', () => {
  const at = setup()
  at.ledger.write({ session: 's', segment: 's/0', calls: [], reading: { mark: undefined, seen: 7, gap: { kind: 'forbidden', since: 5 } } })
  at.ledger.keep('filled', 3)
  at.ledger.name([claude])
  at.ledger.name([{ ...claude, name: 'New name' }])
  const ledger = at.reopen()
  expect([ledger.reading('s/0'), ledger.note('filled'), ledger.note('none')]).toEqual([{ mark: undefined, seen: 7, gap: { kind: 'forbidden', since: 5 } }, 3, undefined])
  expect([...ledger.houses.values()]).toEqual([{ ...claude, name: 'New name' }])
})

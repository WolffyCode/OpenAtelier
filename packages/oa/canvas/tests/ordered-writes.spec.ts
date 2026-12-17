/**
 * The order the Host applies a window's writes in (ordered-writes.ts): by number, whatever order they arrive in; one
 * that comes after its turn passed is stale, a second copy is a duplicate.
 */
import { describe, expect, it } from 'vitest'
import { MISSING_WRITE_PATIENCE_MS, OrderedWrites, type StartTimer } from '../src/host/ordered-writes.ts'
import type { WriteTicket } from '../src/types.ts'

const WINDOW = 'window-1'

/** A clock the test moves by hand. */
function manualClock() {
  const pending = new Set<{ readonly ms: number; readonly run: () => void }>()
  const startTimer: StartTimer = (ms, run) => {
    const timer = { ms, run }
    pending.add(timer)
    return () => { pending.delete(timer) }
  }
  const runOut = () => {
    for (const timer of [...pending]) {
      pending.delete(timer)
      timer.run()
    }
  }
  return { startTimer, pending, runOut }
}

function ticket(seq: number, answeredThrough = 0, writer = WINDOW): WriteTicket {
  return { writer, seq, answeredThrough }
}

/** Writes that only record that they ran, so the order they went in reads back. */
function recorder(order: OrderedWrites<number>) {
  const ran: number[] = []
  const admit = (written: WriteTicket) => order.admit(written, () => {
    ran.push(written.seq)
    return Promise.resolve(written.seq)
  })
  return { ran, admit }
}

describe('ordered writes', () => {
  it('applies a write that arrives early after the one sent before it', async () => {
    const clock = manualClock()
    const { ran, admit } = recorder(new OrderedWrites(clock.startTimer))
    const first = admit(ticket(1))
    const third = admit(ticket(3, 0))
    const second = admit(ticket(2, 0))
    expect(await Promise.all([first, second, third])).toEqual([1, 2, 3].map(value => ({ kind: 'ran', value })))
    expect(ran).toEqual([1, 2, 3])
    expect(clock.pending.size).toBe(0)
  })

  it('goes on without a write that never comes once the patience runs out, and refuses it as stale when it comes late', async () => {
    const clock = manualClock()
    const { ran, admit } = recorder(new OrderedWrites(clock.startTimer))
    await admit(ticket(1))
    const third = admit(ticket(3, 1))
    expect(ran).toEqual([1])
    expect([...clock.pending].map(timer => timer.ms)).toEqual([MISSING_WRITE_PATIENCE_MS])
    clock.runOut()
    expect(await third).toEqual({ kind: 'ran', value: 3 })
    // Applied now it would put its older changes over write 3's.
    expect(await admit(ticket(2, 1))).toEqual({ kind: 'stale' })
    expect(ran).toEqual([1, 3])
  })

  it('does not hold later writes behind one that was refused', async () => {
    const order = new OrderedWrites<string>(manualClock().startTimer)
    const refused = order.admit(ticket(1), () => Promise.reject(new Error('refused')))
    const next = order.admit(ticket(2), () => Promise.resolve('next'))
    await expect(refused).rejects.toThrow('refused')
    expect(await next).toEqual({ kind: 'ran', value: 'next' })
  })

  it('runs a write that arrives twice only once, giving the copy the first one\'s outcome, while it waits and after it ran', async () => {
    const clock = manualClock()
    const { ran, admit } = recorder(new OrderedWrites(clock.startTimer))
    const second = admit(ticket(2))
    const secondCopy = admit(ticket(2))
    const first = await admit(ticket(1))
    expect(await second).toEqual({ kind: 'ran', value: 2 })
    expect(await secondCopy).toEqual({ kind: 'ran', value: 2 })
    const firstCopy = await admit(ticket(1))
    expect(firstCopy.kind).toBe('duplicate')
    expect(firstCopy.kind === 'duplicate' ? await firstCopy.original : undefined).toBe(1)
    expect(first).toEqual({ kind: 'ran', value: 1 })
    expect(ran).toEqual([1, 2])
  })

  it('has no outcome to give a copy of a write its window already had the answer for', async () => {
    const { admit } = recorder(new OrderedWrites(manualClock().startTimer))
    await admit(ticket(1))
    await admit(ticket(2, 1))
    expect(await admit(ticket(1, 1))).toEqual({ kind: 'duplicate', original: undefined })
  })

  it('takes a window it never saw from past what that window had answered, as after a Host restart', async () => {
    const clock = manualClock()
    const { ran, admit } = recorder(new OrderedWrites(clock.startTimer))
    expect(await admit(ticket(6, 5))).toEqual({ kind: 'ran', value: 6 })
    expect(ran).toEqual([6])
    expect(clock.pending.size).toBe(0)
  })

  it('refuses a waiting write as stale when its window already had an answer for it', async () => {
    const clock = manualClock()
    const { ran, admit } = recorder(new OrderedWrites(clock.startTimer))
    const second = admit(ticket(2))
    expect(await admit(ticket(3, 2))).toEqual({ kind: 'ran', value: 3 })
    expect(await second).toEqual({ kind: 'stale' })
    expect(ran).toEqual([3])
  })

  it('keeps each window in its own order', async () => {
    const { ran, admit } = recorder(new OrderedWrites(manualClock().startTimer))
    const other = admit(ticket(1, 0, 'window-2'))
    const waiting = admit(ticket(2))
    await other
    expect(ran).toEqual([1])
    await admit(ticket(1))
    await waiting
    expect(ran).toEqual([1, 1, 2])
  })
})

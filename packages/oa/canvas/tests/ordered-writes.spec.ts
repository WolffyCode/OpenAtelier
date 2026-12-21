/**
 * The order the Host applies a window's writes in (ordered-writes.ts): by number, whatever order they arrive in; one
 * that comes after its turn passed is stale, a second copy is a duplicate.
 */
import { describe, expect, it } from 'vitest'
import { OA_CANVAS_WRITE_TICKET_REFUSED } from '../src/error-codes.ts'
import { MISSING_WRITE_PATIENCE_MS, OrderedWrites, WRITES_AHEAD_LIMIT, type StartTimer } from '../src/host/ordered-writes.ts'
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
    // A copy carries the ticket its write was sent with.
    expect(await admit(ticket(1))).toEqual({ kind: 'duplicate', original: undefined })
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

  it.each([
    ['a fractional number', ticket(1.5)],
    ['NaN', ticket(Number.NaN)],
    ['a negative number', ticket(-1)],
    ['zero', ticket(0)],
    ['a number past the safe integers', ticket(2 ** 53 + 2, 2 ** 53)],
    ['an answeredThrough that is fractional', ticket(2, 0.5)],
    ['an answeredThrough that is negative', ticket(2, -1)],
    ['an answeredThrough that is NaN', ticket(2, Number.NaN)],
    ['an answeredThrough at or past its own number', ticket(2, 2)],
    ['an empty writer', ticket(1, 0, '')],
  ])('refuses a ticket with %s before it runs anything', (_case, malformed) => {
    const clock = manualClock()
    const { ran, admit } = recorder(new OrderedWrites(clock.startTimer))
    expect(() => admit(malformed)).toThrow(expect.objectContaining({ code: OA_CANVAS_WRITE_TICKET_REFUSED }))
    expect(ran).toEqual([])
    expect(clock.pending.size).toBe(0)
  })

  it('refuses a number or an answeredThrough far past its window\'s, and the window goes on as before', async () => {
    const clock = manualClock()
    const { ran, admit } = recorder(new OrderedWrites(clock.startTimer))
    await admit(ticket(1))
    const startedAt = performance.now()
    expect(() => admit(ticket(1e12 + 1, 1e12))).toThrow(expect.objectContaining({ code: OA_CANVAS_WRITE_TICKET_REFUSED }))
    expect(() => admit(ticket(1e12, 1))).toThrow(expect.objectContaining({ code: OA_CANVAS_WRITE_TICKET_REFUSED }))
    expect(() => admit(ticket(2 + WRITES_AHEAD_LIMIT + 1, 1))).toThrow(expect.objectContaining({ code: OA_CANVAS_WRITE_TICKET_REFUSED }))
    // Refusing does not walk the numbers between.
    expect(performance.now() - startedAt).toBeLessThan(100)
    expect(clock.pending.size).toBe(0)
    expect(await admit(ticket(2, 1))).toEqual({ kind: 'ran', value: 2 })
    expect(ran).toEqual([1, 2])
  })

  it('refuses a window it never saw that numbers a write far past what it had answered', () => {
    const { ran, admit } = recorder(new OrderedWrites(manualClock().startTimer))
    expect(() => admit(ticket(WRITES_AHEAD_LIMIT + 2, 0))).toThrow(expect.objectContaining({ code: OA_CANVAS_WRITE_TICKET_REFUSED }))
    expect(ran).toEqual([])
  })

  it('forgets answered gaps but still refuses a gap beyond the confirmation as stale', async () => {
    const clock = manualClock()
    const { ran, admit } = recorder(new OrderedWrites(clock.startTimer))
    await admit(ticket(1))
    // The window had its answers through the limit: everything between is passed in one go.
    expect(await admit(ticket(WRITES_AHEAD_LIMIT + 2, WRITES_AHEAD_LIMIT + 1))).toEqual({ kind: 'ran', value: WRITES_AHEAD_LIMIT + 2 })
    // Then one write is skipped after the patience, right after the stretch before it.
    const later = admit(ticket(WRITES_AHEAD_LIMIT + 4, WRITES_AHEAD_LIMIT + 2))
    clock.runOut()
    expect(await later).toEqual({ kind: 'ran', value: WRITES_AHEAD_LIMIT + 4 })
    for (const answered of [1, 2, WRITES_AHEAD_LIMIT / 2, WRITES_AHEAD_LIMIT + 1]) {
      expect(await admit(ticket(answered))).toEqual({ kind: 'duplicate', original: undefined })
    }
    expect(await admit(ticket(WRITES_AHEAD_LIMIT + 3, 1))).toEqual({ kind: 'stale' })
    expect(ran).toEqual([1, WRITES_AHEAD_LIMIT + 2, WRITES_AHEAD_LIMIT + 4])
  })

  it('keeps a pending outcome and the unanswered part of a skipped range across late tickets', async () => {
    const clock = manualClock()
    const order = new OrderedWrites<number>(clock.startTimer)
    const { admit, ran } = recorder(order)
    await admit(ticket(1))
    const pending = Promise.withResolvers<number>()
    const fourth = order.admit(ticket(4, 1), () => pending.promise)
    clock.runOut()
    await admit(ticket(5, 2))
    expect(await admit(ticket(2))).toEqual({ kind: 'duplicate', original: undefined })
    expect(await admit(ticket(3))).toEqual({ kind: 'stale' })
    const copy = await admit(ticket(4))
    expect(copy.kind === 'duplicate' && copy.original).toBe(pending.promise)
    pending.resolve(44)
    expect(await fourth).toEqual({ kind: 'ran', value: 44 })
    await admit(ticket(6, 5))
    expect(await admit(ticket(3))).toEqual({ kind: 'duplicate', original: undefined })
    expect(await admit(ticket(4))).toEqual({ kind: 'duplicate', original: undefined })
    expect(ran).toEqual([1, 5, 6])
  })
})

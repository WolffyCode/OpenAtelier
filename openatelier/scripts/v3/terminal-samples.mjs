import assert from 'node:assert/strict'
import { loadavg } from 'node:os'

/** @returns A dated sample of the host's 1, 5 and 15 minute load averages. */
export function load() {
  const load = loadavg()
  return { at: new Date().toISOString(), load, highLoad: load[0] > 8 }
}

/**
 * @param name Quantity and unit.
 * @param values Raw observations, in measurement order.
 * @param limits Bounds for the median, nearest-rank P95 or entire set.
 * @returns Whether all requested limits held.
 */
export function report(name, values, limits) {
  assert.ok(values.length >= 30 && values.every(x => Number.isFinite(x) && x > 0))
  const sorted = values.toSorted((a, b) => a - b)
  const n = sorted.length
  const median = (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2
  const stats = { median, p95: sorted[Math.ceil(n * 0.95) - 1], min: sorted[0], max: sorted.at(-1) }
  const passed = Object.entries(limits).every(([key, bound]) => key === 'min' ? stats.min >= bound : stats[key] <= bound)
  console.log(JSON.stringify({ name, n, ...stats, limits, passed, values, ...load() }))
  return passed
}

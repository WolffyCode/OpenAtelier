/** Which color each thing in the chart has. It goes with the thing: neither a filter nor another time changes it. */
import type { UsageChart } from '../types.ts'

/** How many colors tell things apart; the rest is grey. */
export const colorCount = 7

/** @param known An order kept before.
 * @param totals What there is now, by its tokens at any time.
 * @returns That order, with what is new behind it, the most used first.
 */
export function ranked(known: readonly string[], totals: ReadonlyMap<string, number>): string[] {
  const added = [...totals].filter(([key]) => !known.includes(key)).toSorted(([, left], [, right]) => right - left)
  return [...known, ...added.map(([key]) => key)]
}

/** The first seven of an order own a color; others borrow one nothing shown owns.
 * @param order Everything there is.
 * @param shown What the chart shows, the most used first.
 * @returns What gets a color, by the color, and how many are left for the rest.
 */
export function colored(order: readonly string[], shown: readonly string[]): Pick<UsageChart, 'series' | 'restCount'> {
  const drawn = shown.slice(0, colorCount).toSorted((left, right) => order.indexOf(left) - order.indexOf(right))
  const owners = new Map(drawn.filter(key => order.indexOf(key) < colorCount).map(key => [order.indexOf(key), key]))
  for (const key of drawn) {
    if (order.indexOf(key) < colorCount) continue
    const free = Array.from({ length: colorCount }, (_, color) => color).find(color => !owners.has(color))
    if (free !== undefined) owners.set(free, key)
  }
  const series = [...owners].toSorted(([left], [right]) => left - right).map(([color, key]) => ({ key, color }))
  return { series, restCount: shown.length - drawn.length }
}

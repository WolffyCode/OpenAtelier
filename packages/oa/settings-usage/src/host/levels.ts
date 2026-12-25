/** From how many tokens on a day counts as moderate, heavy and very heavy, by what is usual here. */

/** Below these no day is, so a few words a day never look heavy. */
const floors = [10_000_000, 50_000_000, 100_000_000] as const
const shares = [0.3, 0.65, 0.92] as const
/** With fewer days nothing is usual yet. */
const enoughDays = 30
const steps = [1, 2, 5, 10] as const

/** The levels of the days, from the second one on. */
export type Levels = readonly [number, number, number]

function nearestRound(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value))
  return steps.map(step => step * power).reduce((best, round) => (Math.abs(round - value) < Math.abs(best - value) ? round : best))
}

function nextRound(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value) + 1e-9)
  return steps.map(step => step * power).find(round => round > value * 1.0001) ?? 20 * power
}

/** @param totals The tokens of each day with any, in any order.
 * @returns Round numbers, each higher than the one before.
 */
export function levelsOf(totals: readonly number[]): Levels {
  const sorted = totals.toSorted((left, right) => left - right)
  const levelAt = (index: 0 | 1 | 2, before: number): number => {
    const usual = sorted.length < enoughDays ? 0 : nearestRound(sorted[Math.floor(shares[index] * sorted.length)] ?? 1)
    const level = Math.max(floors[index], usual)
    return level > before ? level : nextRound(before)
  }
  const second = levelAt(0, 0)
  const third = levelAt(1, second)
  return [second, third, levelAt(2, third)]
}

/** Only selection may fall through. Once an implementation starts, its result or failure belongs to the caller. */
export interface Candidate<T> {
  id: string
  owner: string
  tier: 'public' | 'official' | 'user'
  priority: number
  available(): boolean
  value: T
}
export type Strategy = 'first' | 'all' | 'sequence'

function compare(a: string, b: string) {
  return a === b ? 0 : a < b ? -1 : 1
}

/** Stable across reloads, changes in discovery order and user locale. */
export function rank<T>(items: Candidate<T>[], preference?: string) {
  const fixed = items.filter(item => item.tier === 'public')
  const choices = fixed.length ? fixed : items
  const preferred = (item: Candidate<T>) => item.owner === preference || item.id === preference
  return choices.filter(item => item.available()).sort((a, b) =>
    Number(preferred(b)) - Number(preferred(a)) ||
    Number(b.tier === 'user') - Number(a.tier === 'user') ||
    b.priority - a.priority || compare(a.owner, b.owner) || compare(a.id, b.id))
}

export class RankedActions<Input = unknown, Output = unknown> {
  private readonly points = new Map<string, Map<string, Candidate<(input: Input) => Output>>>()

  register(point: string, item: Candidate<(input: Input) => Output>) {
    const entries = this.points.get(point) ?? new Map()
    if (entries.has(item.id) || [...entries.values()].some(other => other.tier === 'public') ||
      (item.tier === 'public' && entries.size)) throw new Error('Duplicate or protected action')
    entries.set(item.id, item)
    this.points.set(point, entries)
    return () => {
      if (entries.get(item.id) !== item) return
      entries.delete(item.id)
      if (!entries.size && this.points.get(point) === entries) this.points.delete(point)
    }
  }

  async run(point: string, input: Input, mode: Strategy = 'first', preference?: string) {
    const entries = this.points.get(point)
    const chosen = rank([...(entries?.values() ?? [])], preference)
    const call = (item: Candidate<(input: Input) => Output>) => {
      if (entries?.get(item.id) !== item || !item.available()) throw new Error('Action was withdrawn')
      return item.value(input)
    }
    if (!chosen.length) throw new Error('No available implementation')
    if (mode === 'first') return call(chosen[0]!)
    if (mode === 'all') return Promise.all(chosen.map(async item => call(item)))
    const results: Awaited<Output>[] = []
    for (const item of chosen) results.push(await call(item))
    return results
  }
}

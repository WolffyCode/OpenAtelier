import { expect, it } from 'vitest'
import { clockOf, dayOf, Quarters, weekdayOf } from '../src/host/calendar.ts'
import { colored, ranked } from '../src/host/colors.ts'
import { type House, quarterMs, type Slot } from '../src/host/ledger.ts'
import { levelsOf } from '../src/host/levels.ts'
import { type Books, countUsage } from '../src/host/report.ts'
import { type Dimension, totalOf, type UsageColumn, type UsageFilter, type UsageQuery, type UsageRow } from '../src/types.ts'

const now = new Date(2026, 11, 24, 21, 50)
const today = dayOf(now)
const houses = new Map<number, House>([
  [1, { cli: 'deepseek', house: 'api.deepseek.com', name: 'DeepSeek' }], [2, { cli: 'claude', house: 'open.bigmodel.cn', name: 'GLM' }],
  [3, { cli: 'codex', house: 'open.bigmodel.cn', name: 'GLM' }], [4, { cli: 'claude', house: 'claude/work', name: 'Work' }],
  [5, { cli: 'codex', house: 'ai.example.com', name: 'Relay' }],
])
const folders: Record<string, string> = { a: '/shop', b: '/shop', c: '/docs', d: '/api', gone: '' }
const nothing: UsageFilter = { clis: [], providers: [], models: [], conversations: [], projects: [] }
const query = (more: Partial<UsageQuery> = {}): UsageQuery => ({ range: 'week', filter: nothing, by: null, measure: 'tokens', limit: 100, ...more })

const at = (daysAgo: number, hour: number, minute = 0) => Math.floor(new Date(2026, 11, 24 - daysAgo, hour, minute).getTime() / quarterMs)
const slot = (more: Partial<Slot> = {}): Slot => ({
  quarter: at(0, 9), session: 'a', house: 1, modelId: 'flash', calls: 1, input: 10, cacheRead: 100, cacheWrite: 0, output: 5, cost: 1, unpriced: 0, ...more,
})
const books = (slots: readonly Slot[], more: Partial<Books> = {}): Books => ({
  slots, houses, quarters: new Quarters(), now: today * 24 + 21, folderOf: id => folders[id] ?? '', isSubscribed: house => house.includes('/'),
  showsEstimate: false, orders: { cli: ['deepseek', 'claude', 'codex'], house: [], model: [] }, ...more,
})

/** Numbers that look random and are the same every time. */
function dice(seed: number) {
  let state = seed
  const roll = () => (state = state * 16807 % 2147483647) / 2147483647
  const pick = <T>(list: readonly T[], most: number): T[] => {
    const wanted = Math.ceil(roll() * most)
    return list.filter(() => roll() < 0.5).slice(0, wanted)
  }
  return { roll, pick, below: (limit: number) => Math.floor(roll() * limit) }
}

function many(): Slot[] {
  const { roll, below } = dice(11)
  return Array.from({ length: 3000 }, () => {
    const tokens = { input: below(1000), cacheRead: below(9000), cacheWrite: below(300), output: below(200) + 1 }
    const isPriced = roll() < 0.8
    return slot({
      quarter: at(below(400), below(24), below(60)), session: ['a', 'b', 'c', 'd', 'gone'][below(5)]!, house: 1 + below(5), modelId: `m${String(below(9))}`,
      calls: 1 + below(4), ...tokens, cost: isPriced ? roll() : 0, unpriced: isPriced ? 0 : totalOf(tokens),
    })
  })
}

const total = (rows: readonly UsageRow[]) => rows.reduce((sum, { sums }) => sum + totalOf(sums), 0)
const drawn = (columns: readonly UsageColumn[]) => (
  columns.flatMap(({ values }) => Object.values(values)).reduce((sum, value) => sum + value, 0)
)

it('adds up to the same everywhere, whatever is filtered, split and counted', () => {
  const slots = many()
  const { roll, pick, below } = dice(7)
  let compared = 0
  for (let round = 0; round < 80; round++) {
    const filter: UsageFilter = {
      clis: roll() < 0.4 ? pick(['deepseek', 'claude', 'codex'], 2) : [],
      providers: roll() < 0.4 ? pick([...houses.values()].map(({ cli, house }) => `${cli}/${house}`), 3) : [],
      models: roll() < 0.4 ? pick(['m0', 'm1', 'm2', 'm3', 'm4'], 3) : [],
      conversations: roll() < 0.2 ? pick(['a', 'b', 'c'], 2) : [], projects: roll() < 0.2 ? pick(['/shop', '/docs', ''], 2) : [],
    }
    const ranges = ['today', 'week', 'month', 'all', { from: today - 90, to: today - below(80) }] as const
    const range = ranges[below(5)]!
    const measure = roll() < 0.5 ? 'tokens' : 'cost'
    const showsEstimate = roll() < 0.5
    const by = ([null, 'cli', 'house', 'model'] as const)[below(4)]!
    const report = countUsage(books(slots, { showsEstimate }), query({ range, filter, by, measure }))
    const fits = (list: readonly string[], value: string) => list.length === 0 || list.includes(value)
    const wanted = slots.filter((one) => {
      const { cli, house } = houses.get(one.house)!
      const day = dayOf(new Date(one.quarter * quarterMs))
      return fits(filter.clis, cli) && fits(filter.providers, `${cli}/${house}`) && fits(filter.models, one.modelId)
        && fits(filter.conversations, one.session) && fits(filter.projects, folders[one.session]!) && day >= report.from && day <= report.to
    })
    const tokens = wanted.reduce((sum, one) => sum + totalOf(one), 0)
    expect(totalOf(report.sums)).toBe(tokens)
    expect(report.sums.metered + report.sums.subscribed + report.sums.unpriced).toBe(tokens)
    expect([report.groups, report.conversations, report.projects].map(({ rows }) => total(rows))).toEqual([tokens, tokens, tokens])
    const cost = wanted.reduce((sum, one) => sum + (houses.get(one.house)!.house.includes('/') && !showsEstimate ? 0 : one.cost), 0)
    expect(drawn(report.chart.columns)).toBeCloseTo(measure === 'tokens' ? tokens : cost, 6)
    if (tokens > 0) compared++
  }
  expect(compared).toBeGreaterThan(40)
})

it('has the picture of the days follow the filter and not the time', () => {
  const slots = many()
  const filter = { ...nothing, clis: ['codex'] }
  const week = countUsage(books(slots), query({ filter }))
  const all = countUsage(books(slots), query({ filter, range: 'all' }))
  expect(week.days).toEqual(all.days)
  expect(week.days.tokens).toHaveLength(53 * 7 + weekdayOf(today) + 1)
  expect(weekdayOf(week.days.from)).toBe(0)
  const wanted = slots.filter(one => [3, 5].includes(one.house) && dayOf(new Date(one.quarter * quarterMs)) >= week.days.from)
  expect(week.days.tokens.reduce((sum, one) => sum + one, 0)).toBe(wanted.reduce((sum, one) => sum + totalOf(one), 0))
  expect(week.days.calls.reduce((sum, one) => sum + one, 0)).toBe(wanted.reduce((sum, one) => sum + one.calls, 0))
})

it('cuts the days by the clock of the Host, and a turn over midnight in two', () => {
  const report = countUsage(books([slot({ quarter: at(1, 23, 45) }), slot({ quarter: at(0, 0) })]), query())
  expect(report.chart.columns.slice(-2).map(({ values }) => values)).toEqual([{ deepseek: 115 }, { deepseek: 115 }])
  expect(report.days.tokens.slice(-3)).toEqual([0, 115, 115])
  expect(clockOf(now)).toBe(Date.UTC(2026, 11, 24, 21, 50))
})

it('draws a day by its hours, up to 35 days by the day and more by weeks from Monday', () => {
  const slots = [slot({ quarter: at(80, 9) }), slot({ quarter: at(0, 9, 30) })]
  const hours = countUsage(books(slots), query({ range: 'today' })).chart
  const used = hours.columns.findIndex(({ values }) => values.deepseek)
  expect([hours.unit, hours.columns.length, used, hours.columns.findIndex(({ isFuture }) => isFuture)])
    .toEqual(['hour', 24, 9, 22])
  const past = countUsage(books(slots), query({ range: { from: today - 80, to: today - 80 } })).chart
  expect(past.columns.some(({ isFuture }) => isFuture)).toBe(false)
  expect(countUsage(books(slots), query({ range: 'month' })).chart).toMatchObject({ unit: 'day', columns: { length: 30 } })
  const { chart: weeks, from, to } = countUsage(books(slots), query({ range: 'all' }))
  expect(weeks.unit).toBe('week')
  expect([weeks.columns[0]?.from, weeks.columns.at(-1)?.to]).toEqual([from, to])
  expect(weeks.columns.slice(1).every(column => weekdayOf(column.from) === 0)).toBe(true)
})

it('compares with as many days before, only where they were all counted', () => {
  const slots = [slot({ quarter: at(13, 9) }), slot({ quarter: at(8, 9) }), slot({ quarter: at(7, 9) }), slot()]
  expect(countUsage(books(slots), query()).before).toBe(345)
  expect(countUsage(books(slots), query({ range: 'month' })).before).toBeNull()
  expect(countUsage(books(slots.slice(1)), query()).before).toBeNull()
  expect(countUsage(books(slots), query({ range: 'today' })).before).toBeNull()
  expect(countUsage(books(slots), query({ range: 'all' })).before).toBeNull()
})

it('keeps what is paid, what is on a subscription and what has no price apart', () => {
  const slots = [
    slot({ house: 1, cost: 2 }), slot({ house: 4, cost: 7, session: 'b' }), slot({ house: 5, cost: 0, unpriced: 115, session: 'gone' }),
  ]
  const plain = countUsage(books(slots), query({ measure: 'cost' }))
  expect(plain).toMatchObject({
    sums: { cost: 2, estimate: 7, metered: 115, subscribed: 115, unpriced: 115 }, unpriced: ['ai.example.com'],
    houses: { metered: ['api.deepseek.com', 'ai.example.com'], subscribed: ['claude/work'] },
  })
  expect(plain.groups.rows.map(({ key, unpriced }) => [key, unpriced])).toEqual([['deepseek', []], ['claude', []], ['codex', ['ai.example.com']]])
  expect(plain.chart.series.map(({ key }) => key)).toEqual(['deepseek'])
  const estimated = countUsage(books(slots, { showsEstimate: true }), query({ measure: 'cost' }))
  expect(estimated.groups.rows.map(({ key }) => key)).toEqual(['claude', 'deepseek', 'codex'])
  expect(plain.conversations.rows.map(({ key }) => key)).toEqual(['a', 'b', ''])
})

it.each<[Partial<UsageFilter>, Dimension]>([
  [{}, 'cli'], [{ clis: ['claude'] }, 'house'], [{ clis: ['claude', 'codex'] }, 'cli'], [{ providers: ['codex/ai.example.com'] }, 'model'],
  [{ providers: ['claude/open.bigmodel.cn', 'codex/open.bigmodel.cn'] }, 'model'],
  [{ providers: ['claude/open.bigmodel.cn', 'codex/ai.example.com'] }, 'house'],
  [{ models: ['m0', 'm1'] }, 'model'], [{ models: ['m0'] }, 'house'], [{ conversations: ['a'] }, 'model'],
])('splits by what %j leaves to tell apart', (filter, by) => {
  expect(countUsage(books(many()), query({ range: 'all', filter: { ...nothing, ...filter } })).by).toBe(by)
})

it('offers what fits the steps before, with numbers that picking does not change', () => {
  const slots = [
    slot({ house: 2, modelId: 'glm' }), slot({ house: 4, modelId: 'opus', quarter: at(20, 9) }), slot({ house: 5, modelId: 'gpt' }), slot({ house: 1 }),
  ]
  const { options, tree } = countUsage(books(slots), query({ filter: { ...nothing, clis: ['claude'], providers: ['claude/open.bigmodel.cn'], models: ['other'] } }))
  expect(options.clis.map(({ key, tokens }) => [key, tokens])).toEqual([['claude', 115], ['codex', 115], ['deepseek', 115]])
  expect(options.providers).toEqual([{ key: 'claude/open.bigmodel.cn', tokens: 115 }, { key: 'claude/claude/work', tokens: 0 }])
  expect(options.models).toEqual([{ key: 'glm', tokens: 115 }])
  expect(tree['claude/claude/work']).toEqual(['opus'])
})

it('tells when something was used last while nothing fits the time', () => {
  const report = countUsage(books([slot({ quarter: at(40, 9) })]), query())
  expect([report.lastDay, totalOf(report.sums), report.since]).toEqual([today - 40, 0, today - 40])
  expect(countUsage(books([]), query({ range: 'all' }))).toMatchObject({ since: null, lastDay: null, from: today, to: today })
})

it('ends with today, and shows days before the first call as days without use', () => {
  const slots = [slot({ quarter: at(5, 9) })]
  expect(countUsage(books(slots), query({ range: { from: 0, to: 1e9 } }))).toMatchObject({ from: 0, to: today })
  expect(countUsage(books(slots), query({ range: { from: 0, to: 1 } }))).toMatchObject({ from: 0, to: 1, sums: { calls: 0 } })
})

it('lets the first seven own their color and others borrow a free one', () => {
  const order = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']
  expect(colored(order, ['c', 'a'])).toEqual({ series: [{ key: 'a', color: 0 }, { key: 'c', color: 2 }], restCount: 0 })
  expect(colored(order, ['h', 'b', 'i'])).toEqual({ series: [{ key: 'h', color: 0 }, { key: 'b', color: 1 }, { key: 'i', color: 2 }], restCount: 0 })
  const crowded = colored(order, [...order].reverse())
  expect([crowded.series.length, new Set(crowded.series.map(({ color }) => color)).size, crowded.restCount]).toEqual([7, 7, 2])
  expect(ranked(['b'], new Map([['a', 1], ['b', 5], ['c', 9]]))).toEqual(['b', 'c', 'a'])
})

it('sets the levels of a day by what is usual, as round numbers over a floor', () => {
  const floor = [1e7, 5e7, 1e8]
  expect(levelsOf([])).toEqual(floor)
  expect(levelsOf(Array.from({ length: 29 }, () => 9e9))).toEqual(floor)
  expect(levelsOf(Array.from({ length: 200 }, (_, index) => (index + 1) * 1000))).toEqual(floor)
  expect(levelsOf(Array.from({ length: 200 }, (_, index) => (index + 1) * 2e7))).toEqual([1e9, 2e9, 5e9])
  expect(levelsOf(Array.from({ length: 100 }, () => 3e9))).toEqual([2e9, 5e9, 1e10])
})

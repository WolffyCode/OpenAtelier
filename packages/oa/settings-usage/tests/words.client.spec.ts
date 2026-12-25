import { expect, it } from 'vitest'
import { NO_FILTER, withPicked } from '../src/client/filter.ts'
import { dictionaries } from '../src/client/locales.ts'
import { streaksOf } from '../src/client/streaks.ts'
import { type Words, Writing } from '../src/client/words.ts'

const writingIn = (language: 'zh' | 'en' | 'ja' | 'de'): Writing => {
  const t = ((key: keyof typeof dictionaries.zh, values: Record<string, string | number> = {}) => (
    dictionaries[language][key].replace(/\{(\w+)\}/gu, (_, name: string) => String(values[name]))
  )) as Words
  return new Writing(t, language)
}
const zh = writingIn('zh')
const en = writingIn('en')
const day = (month: number, date: number) => Date.UTC(2026, month - 1, date) / 86_400_000
const yuan = { currency: 'CNY', rate: 7, showsEstimate: false } as const
const dollars = { ...yuan, currency: 'USD' } as const

it('writes three digits of a number and the unit of the language', () => {
  const numbers = [0, 9999, 10_000, 129_300, 12_930_000, 99_940_000, 99_960_000, 355_600_000, 1_934e8, 9.996e11]
  expect(numbers.map(value => zh.short(value))).toEqual([
    '0', '9,999', '1.00 万', '12.9 万', '1,293 万', '9,994 万', '1.00 亿', '3.56 亿', '1,934 亿', '1.00 万亿',
  ])
  expect([9999, 12_930, 999_400, 999_600, 355_600_000, 2.5e12].map(value => en.short(value))).toEqual(['9,999', '12.9K', '999K', '1.00M', '356M', '2.50T'])
  expect([1e7, 1.5e8, 7.5e7, 1e8].map(value => zh.round(value))).toEqual(['1,000 万', '1.5 亿', '7,500 万', '1 亿'])
  expect(writingIn('ja').short(355_600_000)).toBe('3.56億')
  expect(writingIn('de').round(1.5e6)).toBe('1,5 M')
})

it('writes money so that a small amount is not taken for none', () => {
  expect([0, 0.0004, 0.1, 45.142, 2000].map(amount => zh.money(amount, yuan))).toEqual(['¥ 0.00', '¥ <0.01', '¥ 0.70', '¥ 315.99', '¥ 14,000'])
  expect([zh.money(45.142, dollars), zh.exactMoney(0.0004, yuan), zh.axisMoney(75, yuan)]).toEqual(['$ 45.14', '¥ 0.0028', '¥ 75'])
  expect([zh.share(1, 1000), zh.share(0, 5), zh.share(1, 0), zh.share(2, 3)]).toEqual(['<1%', '0%', '0%', '67%'])
})

it('writes days, spans and moments in the order of the language', () => {
  expect([zh.days(day(12, 8), day(12, 19)), zh.days(day(11, 30), day(12, 2)), zh.days(day(12, 8), day(12, 8))])
    .toEqual(['12 月 8 日到 19 日', '11 月 30 日到 12 月 2 日', '12 月 8 日'])
  expect([en.days(day(12, 8), day(12, 19)), en.dayOfWeek(day(12, 24))]).toEqual(['December 8 to 19', 'Thu, December 24'])
  const clock = day(12, 23) * 86_400_000 + (14 * 60 + 20) * 60_000
  expect([day(12, 23), day(12, 24), day(12, 25)].map(today => zh.moment(clock, today))).toEqual(['今天 14:20 ', '昨天 14:20 ', '12 月 23 日 14:20 '])
  expect(zh.spaced('Claude 的 工作账号、Codex 的 GLM')).toBe('Claude 的工作账号、Codex 的 GLM')
})

it('takes everything of a kind for no filter, and lets go of what is not under the rest any more', () => {
  const tree = { 'claude/glm': ['glm', 'air'], 'claude/work': ['opus'], 'codex/glm': ['glm'] }
  const claude = withPicked(NO_FILTER, 'clis', ['claude'], tree)
  const models = withPicked(claude, 'models', ['opus', 'glm'], tree)
  expect([claude.clis, models.models]).toEqual([['claude'], ['opus', 'glm']])
  expect(withPicked(models, 'models', ['opus', 'glm', 'air'], tree).models).toEqual([])
  expect(withPicked(models, 'clis', ['codex'], tree)).toMatchObject({ clis: ['codex'], models: ['glm'] })
  expect(withPicked(models, 'clis', ['codex', 'claude'], tree).clis).toEqual([])
  const provider = withPicked(models, 'providers', ['claude/work'], tree)
  expect([provider.providers, provider.models]).toEqual([['claude/work'], ['opus']])
  expect(withPicked(provider, 'clis', ['codex'], tree)).toMatchObject({ providers: [], models: [] })
})

it('counts days in a row, which today does not break before it is over', () => {
  expect(streaksOf({ tokens: [1, 1, 1, 0, 5, 5, 0] })).toEqual({ used: 5, longest: 3, running: 2 })
  expect(streaksOf({ tokens: [1, 0, 0] })).toEqual({ used: 1, longest: 1, running: 0 })
  expect(streaksOf({ tokens: [0, 1, 1] })).toEqual({ used: 2, longest: 2, running: 2 })
  expect(streaksOf({ tokens: new Array<number>(370).fill(1) })).toEqual({ used: 365, longest: 365, running: 370 })
})

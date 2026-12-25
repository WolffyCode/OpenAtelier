import { expect, it } from 'vitest'
import { officialRate } from '../src/host/prices.ts'
import { houseFor, houseOf } from '../src/host/houses.ts'

const tokens = { input: 10, cacheRead: 0, cacheWrite: 0, output: 0 }
const beijing = (time: string) => ({ ...tokens, at: Date.parse(`${time}+08:00`) })

it.each([
  ['2026-12-24T09:00', 0.3], ['2026-12-24T11:59', 0.3], ['2026-12-24T12:00', 0.15], ['2026-12-24T14:00', 0.3], ['2026-12-24T18:00', 0.15],
  ['2026-12-24T08:59', 0.15], ['2026-12-26T10:00', 0.15], ['2026-10-01T10:00', 0.15], ['2027-02-08T10:00', 0.15], ['2027-02-15T10:00', 0.3],
])('takes the DeepSeek price of %s in Beijing', (time, input) => {
  expect(officialRate('api.deepseek.com', 'deepseek-flash', beijing(time))?.input).toBeCloseTo(input, 9)
})

it('takes the higher price of a large request, by all that was asked', () => {
  const at = Date.parse('2026-12-24T00:00Z')
  const small = officialRate('api.openai.com', 'gpt-daybreak-blue-latest', { ...tokens, input: 2000, cacheRead: 270000, at })
  const large = officialRate('api.openai.com', 'gpt-daybreak-blue-latest', { ...tokens, input: 2001, cacheRead: 270000, at })
  expect([small?.input, large?.input]).toEqual([5, 10])
})

it('knows no price for a relay, for a model that is not listed, or for one listed without a price', () => {
  expect(officialRate('relay.example', 'deepseek-flash', beijing('2026-12-24T10:00'))).toBeUndefined()
  expect(officialRate('api.anthropic.com', 'no-such-model', beijing('2026-12-24T10:00'))).toBeUndefined()
  expect(officialRate('api.z.ai', 'glm-5.3-highspeed', beijing('2026-12-24T10:00'))).toBeUndefined()
})

it('takes providers with one address for one, and accounts for themselves', () => {
  const claude = { id: 'claude-code', kind: 'claude' } as const
  const at = { id: 'glm', name: 'GLM', way: 'address', address: 'https://open.bigmodel.cn/api/anthropic' } as const
  expect(houseOf(claude, at)).toMatchObject({ house: 'open.bigmodel.cn', host: 'open.bigmodel.cn' })
  expect(houseOf({ id: 'codex', kind: 'codex' }, { ...at, address: 'https://open.bigmodel.cn/v1' }).house).toBe('open.bigmodel.cn')
  expect(houseOf(claude, { id: 'official', name: 'Claude', way: 'own', address: '' })).toMatchObject({ house: 'claude-code/official', host: 'api.anthropic.com' })
  expect(houseOf(claude, { id: 'work', name: 'Work', way: 'command', address: '' }).house).toBe('claude-code/work')
  expect(houseFor({ clis: [] }, 'claude-code', 'old')).toEqual({ cli: 'claude-code', house: 'claude-code/old', name: 'old', way: 'gone', host: '' })
})

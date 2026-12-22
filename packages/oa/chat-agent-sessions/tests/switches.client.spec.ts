/** The names of the switches the interface knows. */
import { expect, it } from 'vitest'
import { switchDictionaries, type SwitchesKey } from '../src/client/switches/locales.ts'
import { switchWords } from '../src/client/switches/words.ts'

const translate = (key: SwitchesKey) => switchDictionaries.zh[key]

it('knows a switch by its id, and planning by its category', () => {
  const named = ['fast_mode', 'ultracode', 'service_tier'].map(id => switchWords({ id }, translate)?.label)
  expect(named).toEqual(['快速模式', 'Ultracode', '处理速度'])
  expect(switchWords({ id: 'any', category: 'planning' }, translate)?.label).toBe('先做计划')
  expect(switchWords({ id: 'other', category: 'speed' }, translate)).toBeUndefined()
})

it('names the values it knows and no others', () => {
  const values = switchWords({ id: 'service_tier' }, translate)?.values
  expect([...values ?? []]).toEqual([['default', '标准'], ['flex', '经济'], ['priority', '快速']])
  expect(values?.get('constructor')).toBeUndefined()
})

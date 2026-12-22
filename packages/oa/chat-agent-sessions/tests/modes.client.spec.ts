/** The names of the modes and what they say about each agent. */
import type { ModeEntry } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { modeDictionaries, type ModesKey } from '../src/client/modes/locales.ts'
import { modeWords, planningWords } from '../src/client/modes/words.ts'

const translate = (key: ModesKey) => modeDictionaries.zh[key]
const mode = (patch: Partial<ModeEntry>): ModeEntry => ({ id: 'raw', label: 'Raw', description: 'Its own words', unattended: false, ...patch })

it('calls two agents of one level the same and says how each keeps to it', () => {
  const asking = modeWords(mode({ standing: { level: 'ask-always', practice: 'asks-before-changes' } }), translate)
  const sandboxed = modeWords(mode({ standing: { level: 'ask-always', practice: 'asks-to-leave-read-only' } }), translate)
  expect([asking.label, sandboxed.label]).toEqual(['每次都问', '每次都问'])
  expect(asking.detail).not.toBe(sandboxed.detail)
})

it('warns of a mode nothing is known of, under its own name, and has words for planning', () => {
  expect(modeWords(mode({ unattended: true }), translate)).toEqual({ label: 'Raw', detail: `Its own words\n${translate('unknown')}` })
  expect(planningWords(translate).label).toBe('先做计划')
})

it.each(Object.entries(modeDictionaries))('says what a sandbox is wherever it first names one, in %s', (_locale, words) => {
  const naming = Object.values(words).filter(text => /沙箱|サンドボックス|sandbox|bac à sable|песочниц/iu.test(text))
  const explained = /隔离环境|隔離環境|closed-off environment|environnement isolé|abgeschottete Umgebung|изолированная среда|ambiente isolado/u
  for (const text of naming) expect(text).toMatch(explained)
})

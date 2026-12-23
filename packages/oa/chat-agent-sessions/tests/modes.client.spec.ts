/** The names of the modes and what they say about each agent. */
import type { ModeEntry } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { modeDictionaries, type ModesKey } from '../src/client/modes/locales.ts'
import { modeWords } from '../src/client/modes/words.ts'

const translate = (key: ModesKey) => modeDictionaries.zh[key]
const mode = (patch: Partial<ModeEntry>): ModeEntry => ({ id: 'raw', label: 'Raw', description: 'Its own words', unattended: false, ...patch })

it('calls two agents of one level the same and says how each keeps to it', () => {
  const asking = modeWords(mode({ standing: { level: 'ask-always', practice: 'asks-before-changes' } }), translate)
  const sandboxed = modeWords(mode({ standing: { level: 'ask-always', practice: 'asks-to-leave-read-only' } }), translate)
  expect([asking.label, sandboxed.label]).toEqual(['每次都问', '每次都问'])
  expect(asking.detail).not.toBe(sandboxed.detail)
})

it('warns of a mode nothing is known of, under its own name', () => {
  expect(modeWords(mode({ unattended: true }), translate)).toEqual({ label: 'Raw', detail: `Its own words\n${translate('unknown')}` })
})

it.each(Object.entries(modeDictionaries))('says what a sandbox may do wherever it names one, in %s', (_locale, words) => {
  const naming = Object.values(words).filter(text => /沙箱|サンドボックス|sandbox|entorno (?:aislado|donde)|bac à sable|песочниц/iu.test(text))
  const lookOnly = /只能看|見るだけ|only look|solo pueden mirar|lecture seule|nur lesen|только для чтения|só podem olhar/u
  const projectOnly = new RegExp([
    '只能改这个项目和临时目录',
    'このプロジェクトと一時ディレクトリだけ',
    'only change this project and temporary',
    'solo puede cambiar este proyecto',
    'ne peut modifier que ce projet',
    'kann nur dieses Projekt',
    'только этот проект',
    'só pode mudar este projeto',
  ].join('|'), 'iu')
  expect(naming).toHaveLength(3)
  for (const text of naming) expect(lookOnly.test(text) || projectOnly.test(text), text).toBe(true)
})

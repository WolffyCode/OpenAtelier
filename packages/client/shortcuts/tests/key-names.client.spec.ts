import { describe, expect, it } from 'vitest'
import { keyNameDictionaries, SPOKEN_KEYS, spokenKeyNames } from '../src/client/key-names.ts'

describe('keycap words', () => {
  it('writes the space bar as 「空格」 in Chinese and gives every language a word for each spoken key', () => {
    expect(keyNameDictionaries.zh.Space).toBe('空格')
    for (const dictionary of Object.values(keyNameDictionaries)) {
      expect(Object.keys(dictionary).sort()).toEqual([...SPOKEN_KEYS].sort())
    }
  })

  it('reads each spoken key through the translate function it is given', () => {
    const japanese: Readonly<Record<string, string>> = keyNameDictionaries.ja
    expect(spokenKeyNames(key => japanese[key] ?? key)).toEqual({ Space: 'スペース' })
  })
})

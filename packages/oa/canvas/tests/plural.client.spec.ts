/** Which form a counted sentence takes in each language of the copy (S9 规则表「关有联动的卡」 written for one card). */
import { expect, it } from 'vitest'
import { dictionaries } from '../src/client/locales.ts'
import { pluralFormOf } from '../src/client/plural.ts'

it('says one card in the singular in every language, more by each language\'s own rules', () => {
  for (const locale of Object.keys(dictionaries)) expect(pluralFormOf(1, locale), locale).toBe('one')
  expect(['zh', 'ja', 'en', 'de'].map(locale => pluralFormOf(2, locale))).toEqual(['other', 'other', 'other', 'other'])
  // Russian: 2–4 few, 5–20 many, 21 one again.
  expect([2, 5, 11, 21, 22].map(count => pluralFormOf(count, 'ru'))).toEqual(['few', 'many', 'many', 'one', 'few'])
})

it('words the linked cards of a close for one card apart from several, in every language', () => {
  for (const [locale, words] of Object.entries(dictionaries)) {
    expect(words['close.linkedBody.one'], locale).not.toBe(words['close.linkedBody.other'])
    for (const form of ['one', 'few', 'many', 'other'] as const) expect(words[`close.linkedBody.${form}`], locale).toContain('{count}')
  }
  expect(dictionaries.zh['close.linkedBody.one']).toBe('它连着 {count} 张卡，关掉以后这条线断开，那张卡留着：')
})

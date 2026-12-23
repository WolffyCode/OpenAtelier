/**
 * Which form of a counted sentence a language says: the canvas copy keeps one key per plural form
 * (`<key>.one`, `.few`, `.many`, `.other`), and each language words them as its grammar has them. The locale runtime
 * fills in values only, so the form is picked here.
 * @module
 */

/** The plural forms the canvas copy is written in: the CLDR categories of its eight languages. */
export type PluralForm = 'one' | 'few' | 'many' | 'other'

const KNOWN_FORMS: ReadonlySet<string> = new Set<PluralForm>(['one', 'few', 'many', 'other'])

function isPluralForm(category: string): category is PluralForm {
  return KNOWN_FORMS.has(category)
}

/**
 * Choose the form a counted sentence is said in.
 * @param count - how many.
 * @param locale - the window's language (`zh`, `en`, `ru`…).
 * @returns the form to say it in.
 */
export function pluralFormOf(count: number, locale: string): PluralForm {
  // Exactly one is said in the singular in every language of the copy, Chinese and Japanese too, whose CLDR rules
  // have only `other` (S9 规则表「关有联动的卡」: 「这条线断开，那张卡留着」).
  if (count === 1) return 'one'
  const category = new Intl.PluralRules(locale).select(count)
  return isPluralForm(category) ? category : 'other'
}

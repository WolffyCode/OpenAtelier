/**
 * Characters of a request that cannot be seen, or that change the order in which a text is shown, such as a
 * right-to-left override. They are written out, so that what the user reads is what the agent asked.
 */

/** Line breaks and tabs, and what joins the parts of an emoji, are part of ordinary text. */
const ordinary = [
  String.raw`[\n\t]`, String.raw`\r(?=\n|$)`, String.raw`(?<=\p{Extended_Pictographic})[\uFE0E\uFE0F]`, String.raw`(?<=[0-9#*])\uFE0F(?=\u20E3)`,
  String.raw`(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})`,
].join('|')
const hidden = new RegExp(String.raw`(?!${ordinary})[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]`, 'gu')
const codeDigits = 4

function written(character: string): string {
  const code = (character.codePointAt(0) ?? 0).toString(16).toUpperCase()
  return `⟨U+${code.padStart(codeDigits, '0')}⟩`
}

/** @param value A text, or lists and objects with texts in them.
 * @returns The same with each hidden character written as its code point, such as `⟨U+202E⟩`.
 */
export function withHiddenShown<T>(value: T): T
export function withHiddenShown(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(hidden, written)
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => withHiddenShown(item))
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withHiddenShown<unknown>(item)]))
  }
  return value
}

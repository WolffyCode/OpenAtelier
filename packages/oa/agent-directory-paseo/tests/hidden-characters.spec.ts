/** Which characters are written out, and which are ordinary text. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { withBlanksShown, withHiddenShown } from '../src/hidden-characters.ts'

test('control, format and other invisible characters are written as their code points', () => {
  for (const [code, text] of [
    [0x202E, '⟨U+202E⟩'], [0x2066, '⟨U+2066⟩'], [0x200B, '⟨U+200B⟩'], [0x200D, '⟨U+200D⟩'], [0xFEFF, '⟨U+FEFF⟩'], [0x3164, '⟨U+3164⟩'],
    [0x1B, '⟨U+001B⟩'], [0x2028, '⟨U+2028⟩'], [0xE0041, '⟨U+E0041⟩'], [0xFE0F, '⟨U+FE0F⟩'],
  ] as const) {
    assert.equal(withHiddenShown(`a${String.fromCodePoint(code)}b`), `a${text}b`)
  }
  // A line that is written over the one before it.
  assert.equal(withHiddenShown('rm x\rls  '), 'rm x⟨U+000D⟩ls  ')
})

test('blanks that only look like a space are written out, and the space itself and the wide one are not', () => {
  for (const code of [0xA0, 0x2000, 0x2003, 0x200A, 0x202F, 0x205F, 0x2800]) {
    assert.equal(withBlanksShown(`a${String.fromCodePoint(code)}b`), `a⟨U+${code.toString(16).toUpperCase().padStart(4, '0')}⟩b`)
  }
  assert.equal(withBlanksShown('a b\u3000c\td'), 'a b\u3000c\td')
})

test('line breaks, tabs, emoji and every script stay as they are', () => {
  for (const text of ['a\n\tb\r\nc\r', '⚠️ ❤️‍🔥 👩🏽‍💻 1️⃣ 🇨🇳', '中文　日本語 Ünï עברית', '']) {
    assert.equal(withHiddenShown(text), text)
  }
  const value = { list: ['x', { n: 1, no: null, is: true }] }
  assert.deepEqual(withHiddenShown(value), value)
})

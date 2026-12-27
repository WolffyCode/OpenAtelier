// @vitest-environment jsdom
/** Rich clipboard text remains editable Markdown, including links in tables. */
import { expect, it, vi } from 'vitest'
import { pastedText } from '../src/client/attachments/paste.ts'

const link = '<a href="https://example.com/task">Task</a>'
const markdown = '[Task](https://example.com/task)'

it('uses rich text only when the plain text omits a destination', () => {
  expect(pastedText('Task', '')).toBe('Task')
  expect(pastedText('Task', '<b>Task</b>')).toBe('Task')
  expect(pastedText('Task', link)).toBe(markdown)
  expect(pastedText('**' + markdown + '**', link)).toBe('**' + markdown + '**')
  expect(pastedText(markdown + ' Next', `<p>${link}</p><p><a href="/next">Next</a></p>`)).toBe(markdown + '\n\n[Next](/next)')
})

it('keeps complete Markdown with international or escaped destinations', () => {
  for (const url of ['https://example.com/文件', 'https://例え.テスト/issue', 'https://example.com/a b']) {
    const plain = `| [link](<${url}>) | ~~closed~~ |`
    expect(pastedText(plain, `<a href="${new URL(url).href}">link</a>`)).toBe(plain)
  }
})

it.each([
  ['a@b.com', 'mailto:a@b.com'],
  ['example.com', 'http://example.com/'],
  ['https://example.com/wiki/中文', 'https://example.com/wiki/%E4%B8%AD%E6%96%87'],
])('keeps the original text for a displayed address %s', (label, href) => {
  const plain = 'See ' + label
  expect(pastedText(plain, `See <a href="${href}">${label}</a>`)).toBe(plain)
})

it('keeps pipes and line breaks inside a single GFM table cell', () => {
  const html = `<table><tr><th>Item</th><th>State</th></tr><tr><td>${link} | A</td><td>done<br>today</td></tr></table>`
  expect(pastedText('Item State Task A done today', html)).toBe(
    `| Item | State |\n| --- | --- |\n| ${markdown} \\| A | done<br>today |`,
  )
})

it('preserves headerless HTML and never adds a synthetic heading or drops a rowless caption', () => {
  const html = `<table><tbody><tr><td>${link}</td><td>closed</td></tr></tbody></table>`
  expect(pastedText('Task closed', html)).toBe(html)
  expect(pastedText('Task', link + '<table></table>')).toBe(markdown)
  expect(pastedText('Task', link + '<table><caption>Context</caption></table>')).toBe(markdown + '\n\nContext')
})

it('uses one separator per heading even when one spans two columns', () => {
  const html = `<table><tr><th colspan="2">Group</th><th>State</th></tr><tr><td>${link}</td><td>1</td><td>open</td></tr></table>`
  expect(pastedText('Task', html)).toBe(`| Group | State |\n| --- | --- |\n| ${markdown} | 1 | open |`)
})

it('keeps the heading, divider and data of a nested table inside the outer cell', () => {
  const nested = `<table><tr><th>Item</th></tr><tr><td>${link}</td></tr></table>`
  const html = `<table><tr><th>Group</th></tr><tr><td>${nested}</td></tr></table>`
  expect(pastedText('Task', html)).toBe(`| Group |\n| --- |\n| \\| Item \\|<br>\\| --- \\|<br>\\| ${markdown} \\| |`)
})

it('retains list items as Markdown within a table cell', () => {
  const html = `<table><tr><th>Group</th></tr><tr><td><ul><li>${link}</li><li>B</li></ul></td></tr></table>`
  expect(pastedText('Task', html)).toBe(`| Group |\n| --- |\n| -   ${markdown}<br>-   B |`)
})

it('keeps the original plain text if rich conversion fails', () => {
  const parse = vi.spyOn(DOMParser.prototype, 'parseFromString').mockImplementation(() => { throw new Error('private details') })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    expect(pastedText('Task', link)).toBe('Task')
    expect(warn).toHaveBeenCalledExactlyOnceWith('clipboard conversion', undefined)
  } finally {
    parse.mockRestore()
    warn.mockRestore()
  }
})

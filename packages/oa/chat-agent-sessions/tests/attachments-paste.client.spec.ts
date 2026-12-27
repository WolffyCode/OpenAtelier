// @vitest-environment jsdom
/** Rich clipboard text remains editable Markdown, including links in tables. */
import { expect, it } from 'vitest'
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

it('preserves recognized web links but copies a recognized local target as its label', () => {
  const recognized = 'data-paseo-markdown-recognized-link'
  const html = `<a ${recognized} href="file:///docs">docs</a> and <a ${recognized} href="https://example.com/task">Task</a>`
  expect(pastedText('docs and Task', html)).toBe('docs and ' + markdown)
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

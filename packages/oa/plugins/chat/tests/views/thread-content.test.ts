/** What a reply shows: tables, and what a selection in it copies. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './thread-details.browser.ts'

declare global {
  interface Window {
    details: typeof Fixture
    currentRow: ReturnType<typeof Fixture.show>
    clipboardText: string
    opened: unknown[]
  }
}
const open = testPage('https://content.test/', { entry: 'tests/views/thread-details.browser.ts', globalName: 'details' })

async function reply(t: TestContext, text: string, width = 440) {
  const { page, errors } = await open()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(([text, width]) => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { window.clipboardText = text } } })
    window.currentRow = window.details.show({ type: 'assistant_message', text }, width)
  }, [text, width] as const)
  return page
}
type Page = Awaited<ReturnType<typeof reply>>

/** Select from the start of one element to the end of another, as a drag would, and copy. */
const copied = (page: Page, from: string, to: string) => page.evaluate(([from, to]) => {
  const root = document.body.firstElementChild!.shadowRoot!
  const first = root.querySelector(from)!
  const last = root.querySelector(to)!
  getSelection()!.setBaseAndExtent(first, 0, last, last.childNodes.length)
  const data = new DataTransfer()
  first.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true, composed: true }))
  return data.getData('text/plain')
}, [from, to] as const)

const table = ['| 文件 | 行数 | 说明 |', '|:---|---:|:---:|', '| **a.ts** | 12 | 有竖线 a\\|b |', '| `b.ts` | 3 | |'].join('\n')

test('a table keeps its alignment and copies whole, by rows and by the cell', async (t) => {
  const page = await reply(t, '前面\n\n' + table + '\n\n后面')
  assert.deepEqual(await page.locator('th').evaluateAll(cells => cells.map(cell => getComputedStyle(cell).textAlign)), ['left', 'right', 'center'])
  await page.locator('.detail-table').hover()
  await page.getByRole('button', { name: '复制表格' }).click()
  const whole = ['| 文件 | 行数 | 说明 |', '| :--- | ---: | :---: |', '| **a.ts** | 12 | 有竖线 a\\|b |', '| `b.ts` | 3 |  |'].join('\n')
  assert.equal(await page.evaluate(() => window.clipboardText), whole)
  assert.equal(await copied(page, 'table', 'table'), whole)
  // One cell gives its text alone, and cells without the heading give no table that was never there.
  assert.equal(await copied(page, 'tbody td:nth-child(3)', 'tbody td:nth-child(3)'), '有竖线 a|b')
  assert.equal(await copied(page, 'tbody tr:nth-child(1) td:nth-child(1)', 'tbody tr:nth-child(2) td:nth-child(2)'),
    ['**a.ts**', '12', '有竖线 a|b', '`b.ts`', '3'].join('\n'))
})

test('a selection across blocks copies as written, without the buttons', async (t) => {
  const page = await reply(t, '第一段 **粗** 和 `码`\n\n- 一\n- 二\n\n```ts\nconst a = 1\n\n  return a\n```\n\n' + table)
  assert.equal(await copied(page, '.markdown > :first-child', '.block .code-lines'),
    '第一段 **粗** 和 `码`\n\n- 一\n- 二\n\nconst a = 1\n\n  return a')
  assert.match(await copied(page, '.block', 'table'), /return a\n\n\| 文件 \| 行数/)
})

test('lists copy with their numbers and levels, and a quote as a quote', async (t) => {
  const source = '3. 甲\n4. 乙\n  - 内\n  - 里\n\n> 引一\n> 引二\n\n完'
  const page = await reply(t, '3. 甲\n4. 乙\n   - 内\n   - 里\n\n> 引一\n> 引二\n\n完')
  assert.equal(await copied(page, '.markdown > :first-child', '.markdown > :last-child'), source)
})

test('a wide table scrolls inside its frame on the narrowest card, and one that arrives in pieces ends the same', async (t) => {
  const wide = '| ' + Array.from({ length: 9 }, (_, i) => '很长的列名' + i).join(' | ') + ' |\n' + '|---'.repeat(9) + '|\n| ' + 'x | '.repeat(9)
  const page = await reply(t, wide, 228)
  const [frame, content, row] = await page.evaluate(() => {
    const root = document.body.firstElementChild!.shadowRoot!
    const grid = root.querySelector('.detail-grid')!
    return [grid.clientWidth, grid.scrollWidth, root.querySelector('.assistant')!.scrollWidth]
  })
  assert.ok(frame! <= 228 && content! > frame! && row! <= 228, JSON.stringify([frame, content, row]))
  const [grown, fresh] = await page.evaluate((text) => {
    const row = window.details.show({ type: 'assistant_message', text: '' })
    for (let end = 1; end <= text.length; end++) row.update({ type: 'assistant_message', text: text.slice(0, end) })
    const grown = row.node.querySelector('.markdown')!.innerHTML
    return [grown, window.details.show({ type: 'assistant_message', text }).node.querySelector('.markdown')!.innerHTML]
  }, '说明\n\n' + table + '\n\n- 一\n  - 二\n\n收尾')
  assert.equal(grown, fresh)
})

test('web pages and files open with their address and line, and nothing else can be pressed', async (t) => {
  const page = await reply(t, '')
  const lines = {
    '[页](https://site.test/图?a=1)': ['https://site.test/图?a=1'], 'https://site.test/b': ['https://site.test/b'],
    '[文](src/a%20b.ts#L12)': ['src/a b.ts', 12], '[文](</abs/甲 乙.ts:3:5>)': ['/abs/甲 乙.ts', 3], '[文](file:///abs/c.ts)': ['/abs/c.ts', null],
    '[沙](sandbox:/tmp/d.png)': ['/tmp/d.png', null], '`src/e.ts:7-9`': ['src/e.ts', 7], '`src/f.tsx`': ['src/f.tsx', null], '`g.cs(4,2)`': ['g.cs', 4],
    '[100%.md](100%.md)': ['100%.md', null], '[**粗** `h.ts:1`](i.ts:2)': ['i.ts', 2],
  }
  for (const [text, expected] of Object.entries(lines)) {
    const opened = await page.evaluate((text) => {
      window.opened = []
      window.currentRow = window.details.show({ type: 'assistant_message', text }, 440, window.details.opening(window.opened))
      const links = [...window.currentRow.node.querySelectorAll<HTMLElement>('.detail-link')]
      for (const link of links) link.click()
      return JSON.parse(JSON.stringify([links.length, window.opened, links[0]?.getAttribute('href')])) as unknown[]
    }, text)
    assert.deepEqual(opened, [1, [expected], null], text)
  }
  const texts = ['[坏](javascript:alert(1))', '[信](mailto:a@b.test)', '[数](data:text/html,x)', '[锚](#标题)', '`localhost:3000`', '`127.0.0.1:80`',
    '`cat src/a.ts:1`', '`a.b`', 'README.md', '[x](vscode://file/a.ts:1)', '`npm:react`', '![图](https://site.test/a.png)']
  const pressed = await page.evaluate(texts => texts.filter(text =>
    window.details.show({ type: 'assistant_message', text }, 440, window.details.opening([])).node.querySelector('.detail-link,a,img')), texts)
  assert.deepEqual(pressed, [])
})

test('what nobody opens stays text, a failure says why, and the keyboard opens too', async (t) => {
  const page = await reply(t, '')
  const text = '[页](https://site.test) [文](gone.ts:2)'
  const shown = (only: 'url' | 'file') => page.evaluate(([text, only]) => [...window.details.show({ type: 'assistant_message', text }, 440,
    window.details.opening([], only)).node.querySelectorAll('.detail-link')].map(link => link.textContent), [text, only] as const)
  assert.deepEqual(await shown('url'), ['页'])
  assert.deepEqual(await shown('file'), ['文'])
  await page.evaluate((text) => {
    window.opened = []
    window.currentRow = window.details.show({ type: 'assistant_message', text }, 440, window.details.opening(window.opened))
  }, text)
  const file = page.locator('.detail-link').nth(1)
  await file.focus()
  await page.keyboard.press('Enter')
  assert.equal(await file.getAttribute('title'), '没打开 · 文件不在了')
  assert.deepEqual(await page.evaluate(() => window.opened), [['gone.ts', 2]])
  // Selecting its text by dragging opens nothing, and copies what the reply shows.
  const box = (await page.locator('.detail-link').first().boundingBox())!
  await page.mouse.move(box.x + 1, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 1, box.y + 10, { steps: 4 })
  await page.mouse.up()
  assert.equal(await page.evaluate(() => window.opened.length), 1)
})

test('an address that arrives last makes links of what named it, and leaves every other paragraph alone', async (t) => {
  const pieces = ['先看[文档][1]和[另一篇]。\n\n', '**无关**的一段，有[方括号]。\n\n', '- 列表里的[文档][1]\n\n', '[1]: https://site.test/a', 'bc\n', '[另一篇]: https://site.test/d']
  const page = await reply(t, pieces[0]!)
  const result = await page.evaluate((pieces) => {
    const context = window.details.opening([])
    let text = ''
    const row = window.details.show({ type: 'assistant_message', text }, 440, context)
    const nodes: Element[] = []
    for (const piece of pieces) {
      text += piece
      row.update({ type: 'assistant_message', text })
      const other = row.node.querySelector('.markdown')!.children[1]
      if (other) nodes.push(other)
    }
    const drawn = row.node.querySelector('.markdown')!.innerHTML
    const links = [...row.node.querySelectorAll('a')].map(link => [link.textContent, link.title])
    const whole = window.details.show({ type: 'assistant_message', text }, 440, context).node.querySelector('.markdown')!.innerHTML
    return { isEqual: drawn === whole, links: links.map(([text]) => text), isKept: new Set(nodes).size === 1 }
  }, pieces)
  assert.deepEqual(result, { isEqual: true, links: ['文档', '另一篇', '文档'], isKept: true })
})

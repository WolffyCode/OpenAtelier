import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './diff.browser.ts'

declare global {
  interface Window { diffs: typeof Fixture; copied: string }
}
const open = testPage('https://diff.test/', { entry: 'tests/views/diff.browser.ts', globalName: 'diffs' })

async function shown(t: TestContext, detail: Parameters<typeof Fixture.show>[0], width = 408) {
  const { page, errors } = await open()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { window.copied = text } } })
  })
  const took = await page.evaluate(([detail, width]) => window.diffs.show(detail, width), [detail, width] as const)
  return { page, took, lines: () => page.locator('.code-lines > *').allTextContents() }
}
const numbered = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => '第' + (from + i) + '行')

test('a long change shows eight lines at each end, the rest on demand, and copies all of it', async (t) => {
  const text = numbered(1, 500)
  const { page, lines } = await shown(t, { filePath: 'src/很长的目录/tree.ts', newString: text.join('\n') })
  const ends = [...text.slice(0, 8).map(line => '+ ' + line), '展开其余 484 行', ...text.slice(-8).map(line => '+ ' + line)]
  assert.deepEqual(await lines(), ends)
  await page.getByRole('button', { name: '复制' }).click()
  assert.equal(await page.evaluate(() => window.copied), text.map(line => '+ ' + line).join('\n'))
  await page.getByRole('button', { name: '展开其余' }).click()
  assert.deepEqual(await lines(), [...text.map(line => '+ ' + line), '收起'])
  // The keyboard goes on from the button that took the place of the one pressed.
  await page.keyboard.press('Enter')
  assert.deepEqual(await lines(), ends)
})

test('up to twenty lines are shown whole, and an unchanged edit says so', async (t) => {
  const { page, lines } = await shown(t, { filePath: 'a.ts', newString: numbered(1, 20).join('\n') })
  assert.equal((await lines()).length, 20)
  await page.evaluate(() => window.diffs.show({ filePath: 'a.ts', oldString: '甲', newString: '甲' }, 408))
  assert.deepEqual(await lines(), ['没有改动'])
})

test('a line of megabytes is cut only on screen, and markup in it stays text', async (t) => {
  const long = '<img src=x onerror=alert(1)>'.repeat(120_000)
  const patch = '@@ -1 +1 @@\n-短\n+' + long
  const { page, took, lines } = await shown(t, { filePath: 'a.min.js', unifiedDiff: patch })
  assert.deepEqual(await lines(), ['- 短', '+ ' + long.slice(0, 2000) + '…', '展开全部'])
  assert.equal(await page.locator('.code-lines img').count(), 0)
  assert.ok(took < 100, took + ' ms')
  await page.getByRole('button', { name: '复制' }).click()
  assert.equal(await page.evaluate(() => window.copied.length), patch.length)
  await page.getByRole('button', { name: '展开全部' }).click()
  assert.equal((await lines())[1], '+ ' + long)
})

test('added and removed lines keep their color to the edge when scrolled sideways', async (t) => {
  const { page } = await shown(t, { filePath: 'src/ui-tree/很长很长的目录名/再来一层/TreeView.tsx', unifiedDiff: [
    '@@ -1,3 +1,4 @@', " import { TreeRow } from './TreeRow'", "+import { TreeSearchBox } from './TreeSearchBox' // 一行很长的代码，要横着滚才看得全，看看底色断不断",
    ' ', '-const nodes = visibleNodes(root)', '+const nodes = visibleNodes(root, query)', '@@ -40 +41 @@', '-}', '+})',
  ].join('\n') })
  const rows = await page.locator('.code-lines').evaluate((body) => {
    const scroller = body.parentElement!
    scroller.scrollLeft = scroller.scrollWidth
    if (!scroller.scrollLeft) throw new Error('Nothing to scroll')
    return [...body.querySelectorAll('.added,.removed')].map(row => row.getBoundingClientRect().right >= scroller.getBoundingClientRect().right - 1)
  })
  assert.deepEqual(rows, [true, true, true, true, true])
  assert.equal(await page.locator('.host').evaluate(host => host.scrollWidth > host.clientWidth), false)
  if (process.env.SHOTS) {
    await page.locator('.code-scroll').evaluate((body) => { body.scrollLeft = 0 })
    await page.locator('.code-box').screenshot({ path: process.env.SHOTS })
  }
})

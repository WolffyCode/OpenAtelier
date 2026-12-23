/** Code and tables of a reply in the real window: an edit and a command open, a long block folds, a table turns into a chart. */
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { cards, newChat, openCanvas, say } from '../../canvas/tests/support/composition-window.ts'

it('opens an edit and a command, folds a long block, closes one in place, and draws a table as a chart', { timeout: 120_000 }, async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-blocks')
  const card = page.locator(cards)
  await card.getByText('blocks written').waitFor()
  // What was read while it was written stays open; a conversation opened again starts with long blocks folded.
  await page.reload()
  await card.getByText('blocks written').waitFor()
  const shots = process.env.OA_FILES_SHOTS
  const shoot = async (name: string): Promise<void> => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }

  // The calls a finished answer needed are behind one row.
  await card.locator('[data-turn-process]').click()
  const edit = card.locator('[data-tool="edit"]')
  await edit.locator('[data-expandable]').click()
  await edit.getByText('const nodes = flatten(root)').waitFor()
  const command = card.locator('[data-sample="bash"]')
  await command.locator('[data-expandable]').click()
  const terminal = command.locator('[data-terminal]')
  expect(await terminal.locator('[data-terminal-output]').innerText()).toBe('ok src/tree.ts')
  await terminal.hover()
  await terminal.getByRole('button', { name: 'Run Again', exact: true }).waitFor()
  await shoot('整窗-编辑差异和命令')

  const blocks = card.locator('.md-code-block')

  const long = blocks.nth(1)
  await long.scrollIntoViewIfNeeded()
  expect(await long.locator('.line').count()).toBe(16)
  await shoot('整窗-长代码')
  await long.getByRole('button', { name: 'Show 14 more lines', exact: true }).click()
  expect(await long.locator('.line').count()).toBe(30)

  const json = blocks.nth(2)
  await json.scrollIntoViewIfNeeded()
  const heading = json.locator('[data-code-block-banner]')
  const before = await heading.boundingBox()
  await json.getByRole('button', { name: 'Collapse', exact: true }).click()
  expect(await json.locator('pre').count()).toBe(0)
  const after = await heading.boundingBox()
  expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2)
  await shoot('整窗-收起')

  const table = card.locator('.md-table')
  await table.scrollIntoViewIfNeeded()
  expect(await table.getAttribute('data-table-look')).toBe('grid')
  await table.hover()
  await shoot('整窗-表格')
  await table.getByRole('button', { name: 'Bar chart', exact: true }).click()
  await table.locator('[data-table-chart="bar"] path').first().waitFor()
  await shoot('整窗-柱状图')
  await table.getByRole('button', { name: 'Row lines only', exact: true }).click()
  expect(await table.locator('table').count()).toBe(1)
  expect(await table.getAttribute('data-table-look')).toBe('rows')
})

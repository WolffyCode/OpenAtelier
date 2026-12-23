/** Code, tables and pictures of a reply in the real window, and the calls behind it opened one by one. */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright'
import { expect, it } from 'vitest'
import { cards, newChat, openCanvas, say } from '../../canvas/tests/support/composition-window.ts'

/** The input covers the end of the conversation, so what is looked at goes to the middle. */
const center = (part: Locator): Promise<void> => part.evaluate((element) => { element.scrollIntoView({ block: 'center' }) })

it('opens the calls, folds a long block, closes one in place, draws a table as charts and enlarges a picture', { timeout: 180_000 }, async () => {
  const { page, sandbox } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-blocks')
  const card = page.locator(cards)
  await card.getByText('blocks written').waitFor()
  const written = readdirSync(sandbox.home, { recursive: true, encoding: 'utf8' }).find(path => path.endsWith(join('src', 'tree.ts')))
  await page.screenshot({ path: join(sandbox.home, written!, '../../tree.png') })
  // What was read while it was written stays open; a conversation opened again starts with long blocks folded.
  await page.reload()
  await card.getByText('blocks written').waitFor()
  const shots = process.env.OA_FILES_SHOTS
  const shoot = async (name: string): Promise<void> => { if (shots) await page.screenshot({ path: join(shots, `整窗-${name}.png`) }) }

  // The calls a finished answer needed are behind one row, and there behind one for each stretch of work.
  await card.locator('[data-turn-process]').click()
  const openCall = async (index: number) => {
    const call = page.locator(`[data-chat-call-id="fixture-blocks-${index}"]`)
    const stretch = card.locator('[data-chat-group-key]').filter({ has: call }).locator('[data-process-activity]')
    await stretch.waitFor()
    if (await stretch.getAttribute('aria-expanded') !== 'true') await stretch.click()
    await call.locator('[data-expandable]').click()
    return call
  }
  // The card has its first size here, narrow enough that the command goes under the directory.
  const passed = await openCall(3)
  const narrow = await passed.locator('[data-terminal]').boundingBox()
  expect((await passed.locator('[data-command-text]').boundingBox())?.width).toBeGreaterThan((narrow?.width ?? 0) * 0.8)
  await center(passed)
  await shoot('窄卡命令')
  await card.locator('[data-oa-card-head]').getByRole('button', { name: 'Maximize', exact: true }).click()
  const edit = await openCall(1)
  await edit.getByText('const nodes = flatten(root)').waitFor()
  await center(edit)
  await shoot('编辑差异')
  const read = await openCall(2)
  await read.getByText('return nodes.filter').waitFor()
  await center(read)
  await shoot('读文件')
  expect(await passed.locator('[data-terminal-output]').innerText()).toBe('✓ tree.spec.ts\n✓ rows.spec.ts')
  await passed.locator('[data-terminal]').hover()
  await passed.getByRole('button', { name: 'Run again', exact: true }).waitFor()
  await passed.getByRole('button', { name: 'Open in terminal', exact: true }).waitFor()
  await shoot('命令成功')
  const failed = await openCall(4)
  expect(await failed.locator('[data-terminal-output]').innerText()).toBe('ok src/tree.ts')
  await center(failed)
  await shoot('命令失败')

  const blocks = card.locator('.md-code-block')
  const long = blocks.nth(1)
  await center(long)
  expect(await long.locator('.line').count()).toBe(16)
  await shoot('长代码')
  await long.getByRole('button', { name: 'Show 14 more lines', exact: true }).click()
  expect(await long.locator('.line').count()).toBe(30)

  const json = blocks.nth(2)
  await center(json)
  const heading = json.locator('[data-code-block-banner]')
  const before = await heading.boundingBox()
  await json.getByRole('button', { name: 'Collapse', exact: true }).click()
  expect(await json.locator('pre').count()).toBe(0)
  const after = await heading.boundingBox()
  expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2)
  await shoot('收起')

  const table = card.locator('.md-table').filter({ hasText: '藏 DOM' })
  await center(table)
  expect(await table.getAttribute('data-table-look')).toBe('grid')
  await table.hover()
  await shoot('表格-全封闭')
  await table.getByRole('button', { name: 'Bar chart', exact: true }).click()
  await table.locator('[data-table-chart="bar"]').waitFor()
  await shoot('表格-柱状图')
  await table.getByRole('button', { name: 'Line chart', exact: true }).click()
  await table.locator('[data-table-chart="line"]').waitFor()
  await shoot('表格-折线图')
  await table.getByRole('button', { name: 'Row lines only', exact: true }).click()
  expect(await table.locator('table').count()).toBe(1)
  expect(await table.getAttribute('data-table-look')).toBe('rows')
  await shoot('表格-只有横线')
  const shares = card.locator('.md-table').nth(1)
  await center(shares)
  await shares.hover()
  await shares.getByRole('button', { name: 'Pie chart', exact: true }).click()
  await shares.locator('[data-table-chart="pie"]').waitFor()
  await shoot('表格-饼图')

  await card.getByRole('button', { name: 'View full image: 目录树', exact: true }).click()
  const preview = page.getByRole('dialog')
  await expect.poll(() => preview.getByRole('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1680)
  await shoot('看大图')
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'detached' })
})

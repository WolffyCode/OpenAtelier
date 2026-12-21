/**
 * A compacted conversation on the canvas (headless, the scripted model): its compaction row is there to read and offers
 * nothing to open, as no component shows a summary yet.
 */
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { newChat, openCanvas, say } from '../../canvas/tests/support/composition-window.ts'

/** Compacting asks the model for a summary first. */
const COMPACTION_TIMEOUT = 30_000

it('shows a compaction row that cannot be pressed', { timeout: 120_000 }, async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'first message')
  await page.getByText('script completed').first().waitFor()
  await say(page, '/compact')
  const row = page.locator('[data-compaction-seq]').first()
  await row.waitFor({ timeout: COMPACTION_TIMEOUT })
  const shots = process.env.OA_FILES_SHOTS ?? '/tmp/oa-0321/files-editor/shots'
  await page.screenshot({ path: join(shots, '09-压缩行.png') })
  expect(await row.isDisabled()).toBe(true)
  // A real press on it does nothing: no read, no 「not on the canvas yet」 notice, no new card.
  const box = await row.boundingBox()
  if (box === null) throw new Error('The row is not drawn')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(500)
  expect(await page.getByText('This version cannot display this content on the canvas yet.').count()).toBe(0)
  expect(await page.locator('[data-oa-card]').count()).toBe(1)
})

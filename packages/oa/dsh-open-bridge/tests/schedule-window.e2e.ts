/** What only the built-in agent does, in the conversation's card: a scheduled task it makes, and a workflow it runs. */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { cards, newChat, openCanvas, say } from '../../canvas/tests/support/composition-window.ts'

const shots = process.env.OA_AGENT_SHOTS

async function conversation() {
  const { page } = await openCanvas('script')
  await newChat(page)
  const chat = page.locator(`[data-oa-card="${await page.locator(cards).getAttribute('data-oa-card') ?? ''}"]`)
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `${name}.png`) })
  }
  return { page, chat, shoot }
}

it('shows the task a conversation made, and opens its detail in one card beside it', async () => {
  const { page, chat, shoot } = await conversation()
  await say(page, 'scenario-schedule')
  const made = chat.locator('[data-tool=schedule_create]')
  await made.getByText('Morning tests').waitFor()
  await shoot('90-schedule-card')
  await made.getByRole('button', { name: 'Open', exact: true }).click()
  const detail = page.locator(cards).filter({ hasText: 'Scheduled task' })
  await detail.waitFor()
  await expect.poll(() => detail.getByText('Run the tests and say what failed.').count()).toBeGreaterThan(0)
  expect(await page.locator(cards).count()).toBe(2)
  await shoot('91-schedule-detail')
  // Asked for again, it is the same tab.
  await made.getByRole('button', { name: 'Open', exact: true }).click()
  await page.waitForTimeout(500)
  expect(await page.locator(cards).count()).toBe(2)
})

it('keeps the run of a finished workflow folded away, and shows it with its phases when unfolded', async () => {
  const { page, chat, shoot } = await conversation()
  await say(page, 'scenario-workflow')
  const run = chat.locator('[data-workflow-run]')
  await run.waitFor()
  await expect.poll(() => run.getAttribute('data-run-status')).toBe('completed')
  // A turn that is over folds its process, a step of it what it did, and a run that ended well its phases.
  await shoot('92-workflow-folded')
  const unfold = async (fold: typeof chat) => {
    await fold.waitFor()
    if (await fold.getAttribute('aria-expanded') === 'false') await fold.click()
    await expect.poll(() => fold.getAttribute('aria-expanded')).toBe('true')
  }
  await unfold(chat.locator('[data-turn-process]'))
  await unfold(run.locator('xpath=ancestor::*[@data-chat-group-key][1]').locator('[data-process-activity]').first())
  await unfold(run.locator('[data-disclosure-row]').first())
  for (const part of ['review-tree', 'Read', 'Check']) await run.getByText(part, { exact: true }).first().waitFor()
  await shoot('93-workflow')
})

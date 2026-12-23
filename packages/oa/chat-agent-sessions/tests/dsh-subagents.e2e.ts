/** Subagents of a conversation DSH runs itself, in the window: how one ended, and what it was given to do. */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const shots = process.env.OA_AGENT_SHOTS

type Page = Awaited<ReturnType<typeof openCanvas>>['page']

async function shoot(page: Page, name: string): Promise<void> {
  if (shots === undefined) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

/** A conversation of DSH's own whose first message has the model start a subagent. */
async function started(message: string) {
  const { page } = await openCanvas('script')
  await newChat(page)
  const card = page.locator(`[data-oa-card="${await page.locator(cards).getAttribute('data-oa-card') ?? ''}"]`)
  await card.locator(editor).click()
  await page.keyboard.insertText(message)
  await page.keyboard.press('Enter')
  const pill = card.locator('[data-oa-pill=agents]')
  await pill.waitFor()
  /** Opens the subagent beside, and gives its card. */
  const look = async () => {
    await pill.click()
    await card.locator('[data-oa-task=subagent] button').first().click()
    await expect.poll(() => page.locator(cards).count()).toBe(2)
    return page.locator(cards).filter({ has: page.locator('[data-oa-task-brief]') })
  }
  return { page, card, pill, look }
}

it('says that a subagent failed, and shows what it was given to do', async () => {
  const { page, card, pill, look } = await started('scenario-lost')
  await expect.poll(() => pill.innerText()).toMatch(/1 failed/u)
  await pill.click()
  const row = card.locator('[data-oa-task=subagent]')
  await row.getByText('Read the big fixture').waitFor()
  await row.getByText('Failed').waitFor()
  await shoot(page, '70-dsh-failed')
  await pill.click()
  const child = await look()
  const given = child.locator('[data-chat-flow-kind=turn-trigger]')
  // Neither the line that names the sender nor the guidance for the model.
  await expect.poll(() => given.innerText()).toBe('Given by the main conversation\nRead fixtures/tree-big.json. (scenario-broken)')
  // It has no title of its own: the tab says what the main conversation called it.
  await child.getByRole('tab', { name: /Read the big fixture/u }).waitFor()
  await shoot(page, '71-dsh-task')
})

it('says that a subagent reached its output limit, not that it was stopped', async () => {
  const { page, card, pill } = await started('scenario-trimmed')
  await card.getByText('Copy the big fixture · Reached the output limit').waitFor()
  await pill.click()
  await card.locator('[data-oa-task=subagent]').getByText('Reached the output limit').waitFor()
  await shoot(page, '72-dsh-limit')
})

it('goes from running to done, never by way of stopped', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(globalThis, { oaRowStates: seen })
    new MutationObserver(() => {
      const state = document.querySelector<HTMLElement>('[data-oa-task-call] [data-state]')?.dataset.state
      if (state !== undefined && seen.at(-1) !== state) seen.push(state)
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] })
  })
  await page.locator(cards).locator(editor).click()
  await page.keyboard.insertText('scenario-delegate')
  await page.keyboard.press('Enter')
  const seen = () => page.evaluate(() => (globalThis as { oaRowStates?: string[] }).oaRowStates ?? [])
  await expect.poll(async () => (await seen()).at(-1)).toBe('ok')
  expect(await seen()).not.toContain('stopped')
})

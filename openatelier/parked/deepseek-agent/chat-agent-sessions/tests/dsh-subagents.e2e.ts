/** Subagents of a conversation DSH runs itself, in the window: how one ended, and what it was given to do. */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const shots = process.env.OA_AGENT_SHOTS
/** A turn of the scripted model, on a busy machine. */
const TURN_MS = 15_000

type Page = Awaited<ReturnType<typeof openCanvas>>['page']

async function shoot(page: Page, name: string): Promise<void> {
  if (shots === undefined) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

/** A conversation of DSH's own whose first message has the model start a subagent. */
async function started(message: string) {
  const { page, restartAfterCrash } = await openCanvas('script')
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
  return { page, card, pill, look, restartAfterCrash }
}

type Card = Awaited<ReturnType<typeof started>>['card']

/** Waits until the line of the call that started the subagent stands so. */
async function rowState(card: Card, state: string): Promise<void> {
  await expect.poll(() => card.locator('[data-oa-task-call] [data-state]').first().getAttribute('data-state'), { timeout: TURN_MS }).toBe(state)
}

/** Shows the steps of the first turn. They fold when it ends, and again when what the subagent came to begins the second. */
async function unfold(card: Card): Promise<void> {
  const ended = card.getByText(/^Completed in/u)
  await expect.poll(() => ended.count(), { timeout: TURN_MS }).toBe(2)
  await ended.first().click()
  await card.getByText(/^Coordinated subagents/u).click()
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
  await expect.poll(() => child.locator('[data-oa-title-tab]').innerText()).toBe('Read the big fixture')
  await rowState(card, 'error')
  await shoot(page, '71-dsh-task')
})

it('says that a subagent reached its output limit, not that it was stopped', async () => {
  const { page, card, pill } = await started('scenario-trimmed')
  await rowState(card, 'stopped')
  await unfold(card)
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
  const card = page.locator(cards)
  await card.locator(editor).click()
  await page.keyboard.insertText('scenario-errand')
  await page.keyboard.press('Enter')
  // The turn that started it is over, and the subagent goes on.
  await card.getByText(/^Completed in/u).first().waitFor()
  await rowState(card, 'running')
  await rowState(card, 'ok')
  const seen = await page.evaluate(() => (globalThis as { oaRowStates?: string[] }).oaRowStates ?? [])
  expect(seen).not.toContain('stopped')
})

it('says that a subagent was stopped, by the user or with the Host', async () => {
  const { page, card, pill, look, restartAfterCrash } = await started('scenario-endless')
  await rowState(card, 'running')
  const child = await look()
  await child.getByRole('button', { name: 'Stop generating', exact: true }).click()
  await rowState(card, 'stopped')
  await unfold(card)
  await card.getByText('Watch the fixtures · Stopped').waitFor()
  await pill.click()
  await card.locator('[data-oa-task=subagent]').getByText('Stopped').waitFor()
  await shoot(page, '73-dsh-stopped')
  await pill.click()
  // Given more to do, it runs again, and this time the Host goes down.
  await child.locator(editor).click()
  await page.keyboard.insertText('Go on. (scenario-hold)')
  await page.keyboard.press('Enter')
  await rowState(card, 'running')
  await restartAfterCrash()
  await rowState(card, 'stopped')
})

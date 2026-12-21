/**
 * Optional: a day's use of the real `claude` command behind the owner's relay: its commands, other settings half way,
 * messages that wait or join, an approval that lasts, a plan and a compaction. Runs with OA_REAL_CLAUDE_GLM=1.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { relayEntry, useRelay } from '../../agent-claude/tests/support/glm-relay.ts'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const entry = process.env.OA_REAL_CLAUDE_GLM === '1' ? relayEntry() : undefined
const shots = process.env.OA_AGENT_SHOTS
const TURN_MS = 120_000
const HOST_MS = 60_000

/** A conversation with the real command, its directory trusted and its first turn over. */
async function startedChat() {
  if (entry === undefined) throw new Error('The relay is not set up')
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const relay = useRelay(sandbox, entry)
    onTestFinished(() => relay.stopDaemon())
    return [relay.patch]
  })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `daily-${name}.png`) })
  }
  await newChat(page)
  const card = page.locator(cards).last()
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Claude' }).click({ timeout: HOST_MS })
  await card.getByRole('menuitemradio', { name: 'GLM' }).click()
  await card.getByRole('menuitemradio', { name: /flash/iu }).click()
  await card.getByRole('menuitemradio', { name: /low/iu }).click()
  await page.keyboard.press('Escape')
  const write = async (text: string, key = 'Enter') => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press(key)
  }
  const settled = async () => {
    await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
    await card.getByText('Running', { exact: true }).waitFor({ state: 'hidden', timeout: TURN_MS })
  }
  const say = async (text: string) => {
    await write(text)
    await card.locator('[data-phase=running],[data-phase=awaiting]').waitFor({ timeout: TURN_MS })
  }
  await write('Without any tool, answer with the single word ready.')
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  await card.getByText(/^ready\.?$/iu).waitFor({ timeout: TURN_MS })
  await settled()
  return { page, card, write, say, settled, shoot }
}

it.skipIf(!entry)('lists the commands, goes on with other settings and compacts', { timeout: 6 * TURN_MS }, async () => {
  const { page, card, write, settled, shoot } = await startedChat()
  await card.locator(editor).click()
  await page.keyboard.type('/')
  await page.getByRole('option', { name: /compact/u }).first().waitFor({ timeout: HOST_MS })
  await shoot('1-commands')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Meta+Shift+Enter')
  await write('/effort high')
  await expect.poll(() => card.locator('[data-column=strength]').innerText(), { timeout: HOST_MS }).toMatch(/high/iu)
  await card.locator('[data-mode]').click()
  await card.getByRole('menuitem', { name: /edits/iu }).click()
  await expect.poll(() => card.locator('[data-mode]').innerText(), { timeout: HOST_MS }).toMatch(/edits/iu)
  await shoot('2-settings')
  await card.locator('[data-column=model]').click()
  await card.locator('[data-list=model] [role=menuitemradio]').filter({ hasNotText: /flash/iu }).first().click()
  const strengths = card.locator('[data-list=strength] [role=menuitemradio]')
  if (await strengths.count() > 0) await strengths.first().click()
  await expect.poll(() => card.locator('[data-column=model]').innerText(), { timeout: HOST_MS }).not.toMatch(/flash/iu)
  await page.keyboard.press('Escape')
  await write('Without any tool, answer with the single word changed.')
  await card.getByText(/^changed\.?$/iu).waitFor({ timeout: TURN_MS })
  await settled()
  await shoot('2-model')
  await write('/compact')
  await card.getByText('The conversation so far was compacted').waitFor({ timeout: TURN_MS })
  await settled()
  // One line tells of it from the start to the end.
  expect(await card.getByText(/compact(ed|ing)/iu).count()).toBe(1)
  await shoot('3-compacted')
})

it.skipIf(!entry)('queues and joins messages, and takes an approval that lasts', { timeout: 6 * TURN_MS }, async () => {
  const { card, write, say, settled, shoot } = await startedChat()
  await say('Use the Bash tool to run exactly: sleep 12 && echo slept > slept.txt — then say done.')
  await card.getByRole('button', { name: 'Allow once' }).waitFor({ timeout: TURN_MS })
  await shoot('4-approval')
  await card.getByRole('button', { name: 'Allow once' }).click()
  await card.locator('[data-phase=running]').waitFor()
  await write('Once the command is over, also answer with the word joined.')
  await card.getByText('also answer with the word joined').waitFor({ timeout: HOST_MS })
  expect(await card.locator('[data-queue-dock]').isVisible()).toBe(false)
  await write('Without any tool, answer with the single word queued.', 'Control+Enter')
  await card.locator('[data-queue-dock]').waitFor({ timeout: HOST_MS })
  await shoot('5-queue')
  await card.getByText(/^queued\.?$/iu).waitFor({ timeout: TURN_MS })
  expect(await card.getByText(/\bjoined\b/iu).count()).toBeGreaterThan(1)
  await settled()
  await say('Use the Bash tool to run exactly: touch one.txt')
  const ways = card.getByRole('combobox', { name: 'Ways to allow' })
  await ways.waitFor({ timeout: TURN_MS })
  await ways.selectOption({ index: (await ways.locator('option').count()) - 1 })
  await shoot('6-lasting')
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await settled()
  await say('Use the Bash tool to run exactly once more: touch one.txt')
  await settled()
  await shoot('7-not-asked')
})

it.skipIf(!entry)('plans first, takes what to change, and goes ahead once approved', { timeout: 6 * TURN_MS }, async () => {
  const { page, card, write, settled, shoot } = await startedChat()
  await write('/plan Plan to create hello.txt with the word hello. Keep the plan to three lines and ask for approval right away.')
  const start = card.getByRole('button', { name: 'Start', exact: true })
  await start.waitFor({ timeout: 2 * TURN_MS })
  await shoot('8-plan')
  await card.getByRole('button', { name: /say what to change/u }).click()
  await card.getByPlaceholder(/say what to change/u).fill('Use the word hi instead')
  await card.getByRole('button', { name: 'Reject' }).click()
  await start.waitFor({ state: 'hidden' })
  await start.waitFor({ timeout: 2 * TURN_MS })
  await shoot('9-plan-changed')
  await start.click()
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.or(card.locator('[data-phase=idle]')).first().waitFor({ timeout: TURN_MS })
  if (await allow.isVisible()) await allow.click()
  await settled()
  await page.keyboard.press('Meta+Shift+Enter')
  await shoot('10-done')
})

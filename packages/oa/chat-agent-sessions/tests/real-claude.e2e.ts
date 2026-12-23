/**
 * Optional: the real `claude` command behind the owner's relay, in the whole window, from choosing it to going on after
 * the Host was away. Runs with OA_REAL_CLAUDE_GLM=1 on a machine that has the relay.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { relayEntry, useRelay } from '../../agent-claude/tests/support/glm-relay.ts'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const entry = process.env.OA_REAL_CLAUDE_GLM === '1' ? relayEntry() : undefined
const shots = process.env.OA_AGENT_SHOTS
/** How long the model may take for one turn. */
const TURN_MS = 180_000
const HOST_MS = 60_000

it.skipIf(!entry)('chats with the real command: trust, approve, refuse, stop, reopen and go on after the Host was away', { timeout: 6 * TURN_MS }, async () => {
  if (entry === undefined) return
  let redact = (text: string): string => text
  try {
    const { page, stopHost, startHost } = await openCanvas('script', 'dark', [], (sandbox) => {
      const relay = useRelay(sandbox, entry)
      redact = relay.redact
      // Registered before the Host starts, so it runs after the Host stopped.
      onTestFinished(() => relay.stopDaemon())
      return [relay.patch]
    })
    const shoot = async (name: string) => {
      if (shots === undefined) return
      mkdirSync(shots, { recursive: true })
      await page.screenshot({ path: join(shots, `real-${name}.png`) })
    }
    await newChat(page)
    const card = page.locator(cards).last()
    const say = async (text: string) => {
      await card.locator(editor).click()
      await page.keyboard.insertText(text)
      await page.keyboard.press('Enter')
      // Its turn runs, or, for the first message, the directory is asked about before one starts.
      await card.getByText('Trust this directory?').or(card.locator('[data-phase=running]')).first().waitFor({ timeout: TURN_MS })
    }
    const settled = async () => {
      await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
      await card.getByText('Running', { exact: true }).waitFor({ state: 'hidden', timeout: TURN_MS })
    }

    await card.locator('[data-column=cli]').click()
    await card.getByRole('menuitemradio', { name: 'Claude' }).click({ timeout: HOST_MS })
    await shoot('01-suppliers')
    await card.getByRole('menuitemradio', { name: 'GLM', exact: true }).click()
    await card.getByRole('menuitemradio', { name: /flash/iu }).click()
    await card.getByRole('menuitemradio', { name: /low/iu }).click()
    await page.keyboard.press('Escape')
    await shoot('02-chosen')

    await say('Use the Bash tool to run exactly this command and nothing else: echo canvas > note.txt && cat note.txt — then answer in one short sentence.')
    const trust = card.getByRole('button', { name: 'Trust', exact: true })
    await trust.waitFor({ timeout: TURN_MS })
    await shoot('03-trust')
    await trust.click()
    const allow = card.getByRole('button', { name: 'Allow once' })
    await allow.waitFor({ timeout: TURN_MS })
    expect(await card.locator('[data-approval-command]').innerText()).toContain('echo canvas > note.txt')
    await shoot('03-approval')
    await allow.click()
    await settled()
    await shoot('04-done')

    await say('Use the Bash tool to run exactly this command: rm note.txt')
    // A refusal carries what to do instead to the agent.
    await card.getByRole('button', { name: /say what to change/u }).click({ timeout: TURN_MS })
    await card.getByPlaceholder(/say what to change/u).fill('Keep the file. Use no tool and reply with the single word kept.')
    await card.getByRole('button', { name: 'Reject' }).click()
    await card.locator('[data-conversation-scroll]').getByText(/^kept\.?$/iu).last().waitFor({ timeout: TURN_MS })
    await settled()
    await shoot('05-refused')
    await say('First use the Read tool on note.txt. Then use the Bash tool to run exactly: ls /no-such-directory — then stop.')
    await allow.click({ timeout: TURN_MS })
    await settled()
    // What each tool gave back can be opened, in its own words or, for the refusal, in ours.
    await page.keyboard.press('Meta+Shift+Enter')
    const folded = card.locator('[aria-expanded=false]:visible', { hasText: /^(?:Completed in|Ran|Read|Bash|Explored|Edited)/u })
    for (let opened = 0; opened < 16 && await folded.count() > 0; opened += 1) await folded.first().click({ position: { x: 4, y: 8 } })
    await shoot('05-tools-open')
    if (shots !== undefined) writeFileSync(join(shots, 'real-tools.txt'), redact(await card.innerText()))
    await page.keyboard.press('Meta+Shift+Enter')

    await say('Without using any tool, count from 1 to 500 in words, one per line.')
    await card.getByText(/seven/iu).last().waitFor({ timeout: TURN_MS })
    await shoot('06-streaming')
    await page.keyboard.press('Escape')
    await settled()
    await card.getByText(/^Stopped/u).last().waitFor()
    await shoot('07-stopped')

    await page.reload()
    await card.getByText('Use the Bash tool to run exactly this command: rm note.txt').waitFor({ timeout: HOST_MS })
    await shoot('08-reopened')

    await stopHost()
    await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_MS }).toBe('offline')
    await startHost()
    await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_MS }).not.toBe('offline')
    await say('What was the first command I asked you to run? Answer with the command alone.')
    await settled()
    await shoot('09-after-restart')
  } catch (error) {
    throw new Error(redact(error instanceof Error ? error.stack ?? error.message : String(error)), { cause: undefined })
  }
})

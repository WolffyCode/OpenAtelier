/**
 * Optional: the approval card for calls of the real `claude` command that go further than usual: a command left running
 * in the background, an edit of every match and a command outside the sandbox. Runs with OA_REAL_CLAUDE_GLM=1.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { relayEntry, useRelay } from '../../agent-claude/tests/support/glm-relay.ts'
import { cardSizes, resizeCard } from '../../canvas/tests/support/card-size.ts'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const entry = process.env.OA_REAL_CLAUDE_GLM === '1' ? relayEntry() : undefined
const shots = process.env.OA_AGENT_SHOTS
const TURN_MS = 120_000
const HOST_MS = 60_000

it.skipIf(!entry)('warns of what a call does beyond the usual, and carries it out once allowed', { timeout: 6 * TURN_MS }, async () => {
  if (entry === undefined) throw new Error('The relay is not set up')
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const relay = useRelay(sandbox, entry)
    onTestFinished(() => relay.stopDaemon())
    return [relay.patch]
  })
  await newChat(page)
  const card = page.locator(cards).last()
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Claude' }).click({ timeout: HOST_MS })
  await card.getByRole('menuitemradio', { name: 'GLM', exact: true }).click()
  await card.getByRole('menuitemradio', { name: /flash/iu }).click()
  await card.getByRole('menuitemradio', { name: /low/iu }).click()
  await page.keyboard.press('Escape')
  const allow = card.getByRole('button', { name: 'Allow once' })
  const caution = card.locator('[data-approval-caution]')
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `claude-${name}.png`) })
  }
  const say = async (text: string) => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
  }
  const settled = async () => {
    await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
    await card.getByText('Running', { exact: true }).waitFor({ state: 'hidden', timeout: TURN_MS })
  }
  /** The card in both sizes, with a single way to allow it. */
  const warned = async (name: string, warning: string) => {
    await allow.waitFor({ timeout: TURN_MS })
    await caution.waitFor()
    for (const size of cardSizes.toReversed()) {
      await resizeCard(page, card, size)
      await shoot(`${name}-${String(size.width)}`)
    }
    expect(await caution.innerText()).toBe(warning)
    expect(await card.getByRole('combobox', { name: 'Ways to allow' }).count()).toBe(0)
  }

  // Claude Code does not ask for a command that only sleeps.
  await say('Use the Bash tool with run_in_background set to true to run exactly: touch begun.txt && sleep 300 — then reply with the single word: started')
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  await warned('background', 'The command keeps running in the background until it ends or you stop it')
  await allow.click()
  const strip = card.locator('[data-oa-tasks]')
  await strip.getByRole('button', { name: '1 running in the background' }).click({ timeout: TURN_MS })
  await strip.locator('[data-oa-task=command]').getByRole('button', { name: 'Stop' }).click()
  await strip.locator('[data-oa-task=command]').waitFor({ state: 'hidden', timeout: HOST_MS })
  await settled()

  await say('Use the Bash tool to run exactly: printf "pear one\\npear two\\npear three\\n" > list.txt — then read list.txt with the Read tool, and use the Edit tool once, with replace_all set to true, to replace pear with plum in it. Then reply: done')
  await allow.click({ timeout: TURN_MS })
  await caution.waitFor({ timeout: TURN_MS })
  const label = await card.locator('[data-approval-location]').getAttribute('aria-label')
  const list = label?.replace(/^File: /u, '') ?? ''
  await warned('replace-all', 'Every match in the file is replaced, not only the one shown')
  await allow.click()
  await settled()
  expect(readFileSync(list, 'utf8')).toBe('plum one\nplum two\nplum three\n')

  await say('Use the Bash tool with dangerouslyDisableSandbox set to true to run exactly: touch out.txt — then reply: done')
  await warned('sandbox', 'Once allowed it runs outside the sandbox and may reach any file and the network')
  await allow.click()
  await settled()
  expect(existsSync(join(dirname(list), 'out.txt'))).toBe(true)
})

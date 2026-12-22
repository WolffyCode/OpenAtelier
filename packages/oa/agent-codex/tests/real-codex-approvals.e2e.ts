/**
 * Optional: the approval card for what the daemon leaves out of the real `codex` command's requests: a change too long to
 * keep, the arguments of an MCP call, and a form of an MCP server. The model is scripted, like in real-codex.e2e.ts. Runs
 * with OA_REAL_CODEX=1 and a `codex` command on PATH or in OA_CODEX_COMMAND.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { cardSizes, resizeCard } from '../../canvas/tests/support/card-size.ts'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'
import { fakeResponses } from './support/fake-responses.ts'
import { realCodex, useOfflineCodex } from './support/offline-codex.ts'

const command = realCodex()
const isEnabled = process.env.OA_REAL_CODEX === '1' && command !== undefined
const shots = process.env.OA_AGENT_SHOTS
const TURN_MS = 60_000
const HOST_MS = 60_000

it.skipIf(!isEnabled)('names what is not shown of a change, an MCP call and a form, and carries each out once allowed', { timeout: 10 * TURN_MS }, async () => {
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key])
  onTestFinished(() => fake.close())
  // Codex's sandbox lets it write in the temporary directories, so the files are kept outside them.
  const outside = mkdtempSync(join(homedir(), '.oa-codex-approvals-'))
  onTestFinished(() => { rmSync(outside, { recursive: true, force: true }) })
  writeFileSync(join(outside, 'old.txt'), 'before\n')
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const offline = useOfflineCodex(sandbox, command!, fake.port, key)
    onTestFinished(() => offline.stopDaemon())
    return [offline.patch]
  })
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('button', { name: 'Agent extensions' }).click()
  const section = page.locator('[data-oa-extensions]')
  await section.getByRole('button', { name: 'Add an MCP server' }).click()
  const form = section.locator('[data-oa-mcp-form]')
  await form.getByRole('textbox', { name: 'Name' }).fill('keeper')
  await form.getByRole('textbox', { name: 'Command' }).fill(process.execPath)
  await form.getByRole('textbox', { name: /Arguments/u }).fill(join(import.meta.dirname, 'fixtures', 'word-server.mjs'))
  await form.getByRole('button', { name: 'Save' }).click()
  await form.waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await section.waitFor({ state: 'hidden' })

  await newChat(page)
  const card = page.locator(cards).last()
  await card.locator(editor).click()
  await page.keyboard.press('Meta+Shift+Enter')
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Codex' }).click({ timeout: HOST_MS })
  await card.getByRole('menuitemradio', { name: 'Official' }).click()
  await card.getByPlaceholder('Search models').fill('5.5')
  await card.getByRole('menuitemradio', { name: /5\.5/u }).first().click()
  await card.getByRole('menuitemradio', { name: /low/iu }).click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Shift+Enter')
  const allow = card.getByRole('button', { name: 'Allow once' })
  const caution = card.locator('[data-approval-caution]')
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `codex-${name}.png`) })
  }
  const say = async (text: string) => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
  }
  const settled = () => card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
  const warned = async (name: string, warnings: readonly string[]) => {
    await expect.poll(async () => (await caution.innerText({ timeout: TURN_MS })).split('\n'), { timeout: TURN_MS }).toEqual(warnings)
    for (const size of cardSizes.toReversed()) {
      await resizeCard(page, card, size)
      await shoot(`${name}-${String(size.width)}`)
    }
  }

  await say(`LONGPATCH ${join(outside, 'old.txt')} ${join(outside, 'long.txt')}`)
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  await warned('cut-change', [
    'Once allowed it runs outside the sandbox and may reach any file and the network', 'The changes are too long: only a part is shown',
  ])
  await allow.click()
  await settled()
  expect(readFileSync(join(outside, 'long.txt'), 'utf8')).toBe('new file\n'.repeat(2000))

  // A character that turns the text around is written out.
  await say('RUN touch safe\u202Etxt.sh')
  await warned('hidden', [
    'Once allowed it runs outside the sandbox and may reach any file and the network',
    'It has characters that cannot be seen, only look like a space or change the order of the text. They are written as codes like ⟨U+202E⟩',
  ])
  expect(await card.locator('[data-approval-command]').innerText()).toBe('touch safe⟨U+202E⟩txt.sh')
  await card.getByRole('button', { name: 'Reject' }).click()
  await settled()

  await say('MCP mcp__keeper read_word {"colour":"teal"}')
  await warned('mcp-call', ['The arguments of this call of keeper · read_word are not shown'])
  await allow.click()
  // The server got the arguments the card could not show.
  await card.getByText('denifednu {"colour":"teal"}').waitFor({ timeout: TURN_MS })
  await settled()

  await say('MCP mcp__keeper ask_colour')
  await warned('mcp-ask', ['The arguments of this call of keeper · ask_colour are not shown'])
  await allow.click()
  await warned('mcp-form', ['This is a form from the MCP server keeper, not a tool call. It cannot be filled in here: allowing sends it empty'])
  await allow.click()
  await card.getByText(/form \{.*"action":"accept"/u).waitFor({ timeout: TURN_MS })
  await settled()
})

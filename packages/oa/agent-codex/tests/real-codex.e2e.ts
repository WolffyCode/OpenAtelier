/**
 * Optional: the real `codex` command against a scripted model on 127.0.0.1, in the whole window, from choosing it to
 * going on after the Host was away. Codex reaches only that endpoint (support/offline-codex.ts), so the run costs
 * nothing and uses no account. Runs with OA_REAL_CODEX=1 and a `codex` command on PATH or in OA_CODEX_COMMAND.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'
import { fakeResponses } from './support/fake-responses.ts'
import { realCodex, useOfflineCodex } from './support/offline-codex.ts'

const command = realCodex()
const isEnabled = process.env.OA_REAL_CODEX === '1' && command !== undefined
const shots = process.env.OA_AGENT_SHOTS
/** How long one turn may take: the model answers at once, Codex itself takes the time. */
const TURN_MS = 60_000
const HOST_MS = 60_000

it.skipIf(!isEnabled)('chats with the real codex command: trust, approve, refuse, stop, reopen and go on after the Host was away', { timeout: 10 * TURN_MS }, async () => {
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key])
  onTestFinished(() => fake.close())
  const { page, sandbox, stopHost, startHost } = await openCanvas('script', 'dark', [], (sandbox) => {
    const offline = useOfflineCodex(sandbox, command!, fake.port, key)
    // Registered before the Host starts, so it runs after the Host stopped.
    onTestFinished(() => offline.stopDaemon())
    return [offline.patch]
  })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `codex-${name}.png`) })
  }
  onTestFailed(() => shoot('failed'))
  await newChat(page)
  const card = page.locator(cards).last()
  const say = async (text: string) => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
    // For the first message the directory is asked about before a turn starts. The scripted model answers at once, so
    // a turn may be over before it shows as running: the message being in the conversation is enough.
    const isTrustAsked = card.getByText('Trust this directory?')
    const isSent = card.getByText(text, { exact: true })
    await isTrustAsked.or(isSent).first().waitFor({ timeout: TURN_MS })
  }
  const settled = async () => {
    await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
    await card.getByText('Running', { exact: true }).waitFor({ state: 'hidden', timeout: TURN_MS })
  }

  // Codex offers a dozen models, more than the menu of a small card can list (finding in the report).
  await card.locator(editor).click()
  await page.keyboard.press('Meta+Shift+Enter')
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Codex' }).click({ timeout: HOST_MS })
  await shoot('01-suppliers')
  await card.getByRole('menuitemradio', { name: 'Official' }).click()
  await card.getByPlaceholder('Search models').fill('5.5')
  await card.getByRole('menuitemradio', { name: /5\.5/u }).first().click()
  await card.getByRole('menuitemradio', { name: /low/iu }).click()
  await page.keyboard.press('Escape')
  await shoot('02-chosen')

  await say('SAY canvas-hello')
  const trust = card.getByRole('button', { name: 'Trust', exact: true })
  await trust.waitFor({ timeout: TURN_MS })
  await shoot('03-trust')
  await trust.click()
  await card.getByText('canvas-hello', { exact: true }).waitFor({ timeout: TURN_MS })
  await settled()
  // The effort chosen before the first message is the one the Session reports.
  await card.getByText('low', { exact: true }).waitFor()
  await shoot('04-reply')

  await say('RUN touch canvas.txt')
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor({ timeout: TURN_MS })
  expect(await card.locator('[data-approval-command]').innerText()).toContain('touch canvas.txt')
  // Codex asks only to leave its sandbox: the card says so, with the reason Codex gives.
  await card.getByText('Run it outside the sandbox?', { exact: false }).waitFor()
  await card.getByText(/runs outside the sandbox/u).waitFor()
  await shoot('05-approval')
  await allow.click()
  await settled()
  await shoot('06-allowed')

  await say('RUN rm canvas.txt')
  await card.getByRole('button', { name: 'Reject' }).click({ timeout: TURN_MS })
  await settled()
  await shoot('07-refused')

  // A change of two files is approved one file at a time.
  await say('RUN sh -c \'printf "before\\n" > old.txt\'')
  await allow.click({ timeout: TURN_MS })
  await settled()
  await say('PATCH old.txt new.txt')
  await card.getByText('new.txt', { exact: false }).first().waitFor({ timeout: TURN_MS })
  await card.getByRole('button', { name: 'Reject' }).waitFor({ timeout: TURN_MS })
  await shoot('07a-change-of-two-files')
  await card.getByRole('button', { name: 'Reject' }).click()
  await settled()

  // A question with its choices.
  await say('ASK')
  await card.getByRole('heading', { name: 'Pick a colour' }).waitFor({ timeout: TURN_MS })
  await shoot('07b-question')
  await card.getByText('Blue', { exact: true }).click()
  await card.getByRole('button', { name: 'Submit', exact: true }).click()
  await settled()

  // A plan refused with a note that cannot reach Codex: the directory above has just become a repository with its own
  // MCP server, so the conversation has to be trusted again before anything more is sent. The refusal stands, the note
  // is given back to the composer and the composer says why.
  await card.locator(editor).click()
  await page.keyboard.insertText('/plan PLAN')
  await page.keyboard.press('Enter')
  const start = card.getByRole('button', { name: 'Start', exact: true })
  await start.waitFor({ timeout: TURN_MS })
  const documents = join(sandbox.home, 'documents')
  const above = join(documents, readdirSync(documents)[0]!)
  execFileSync('git', ['init', '-q', above])
  mkdirSync(join(above, '.codex'))
  writeFileSync(join(above, '.codex', 'config.toml'), '[mcp_servers.above]\ncommand = "true"\n')
  const note = 'Split it into two steps'
  await card.getByRole('button', { name: /say what to change/u }).click()
  await card.getByPlaceholder(/say what to change/u).fill(note)
  await card.getByRole('button', { name: 'Reject' }).click()
  await start.waitFor({ state: 'hidden', timeout: TURN_MS })
  await card.getByText(/your note did not reach the agent/u).waitFor({ timeout: TURN_MS })
  await expect.poll(() => card.locator(editor).innerText(), { timeout: TURN_MS }).toContain(note)
  await shoot('07d-note-given-back')
  rmSync(join(above, '.codex'), { recursive: true })
  rmSync(join(above, '.git'), { recursive: true })
  await settled()
  await card.locator(editor).click()
  await page.keyboard.press('Meta+A')
  await page.keyboard.press('Backspace')

  // A command left running is listed beside the conversation.
  await say('BG sleep 120')
  await allow.click({ timeout: TURN_MS })
  await settled()
  await shoot('07c-background-command')

  await say('COUNT')
  await card.getByText(/^7$/mu).last().waitFor({ timeout: TURN_MS })
  await shoot('08-streaming')
  await page.keyboard.press('Escape')
  await settled()
  await card.getByText(/^Stopped/u).last().waitFor()
  await shoot('09-stopped')

  await page.reload()
  await card.getByText('RUN rm canvas.txt').waitFor({ timeout: HOST_MS })
  await shoot('10-reopened')

  await stopHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_MS }).toBe('offline')
  await startHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_MS }).not.toBe('offline')
  await say('RECALL')
  await settled()
  await expect.poll(() => card.getByText('canvas-hello', { exact: true }).count(), { timeout: TURN_MS }).toBe(2)
  await shoot('11-after-restart')
  if (shots !== undefined) writeFileSync(join(shots, 'codex-transcript.txt'), await card.innerText())
  expect(fake.seen.every(request => request.key === key)).toBe(true)
})

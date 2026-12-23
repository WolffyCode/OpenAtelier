/**
 * Optional: a conversation of the real `claude` command goes on once the key it was refused for is mended, without a new
 * conversation. The endpoint is a script on 127.0.0.1 (support/fake-anthropic.ts) and the command may reach nothing else, so
 * the run costs nothing and uses no account. Runs with OA_REAL_CLAUDE=1.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { fakeAnthropic, fakeSupplier, realClaude, useOfflineClaude } from '../../agent-claude/tests/support/fake-anthropic.ts'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const command = realClaude()
const isEnabled = process.env.OA_REAL_CLAUDE === '1' && command !== undefined
const shots = process.env.OA_AGENT_SHOTS
const keyVariable = 'OA_FAKE_ANTHROPIC_KEY'
const limits = { CLAUDE_CODE_MAX_RETRIES: '1' }
const TURN_MS = 60_000
const HOST_MS = 60_000
/** The Host watches the file of stored keys and reads it again a moment after a change. */
const CREDENTIALS_MS = 2_000
/** Claude Code notices a changed settings file only after a while. */
const SETTINGS_MS = 4_000

/** A window whose Claude reaches only the scripted endpoint, and its one card. */
async function openChat(wrongKey?: string) {
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeAnthropic(key)
  onTestFinished(() => fake.close())
  const { page, sandbox } = await openCanvas('script', 'dark', [], (prepared) => {
    if (wrongKey !== undefined) prepared.env[keyVariable] = wrongKey
    const suppliers = wrongKey === undefined ? {} : { suppliers: fakeSupplier(fake.port, keyVariable) }
    const offline = useOfflineClaude(prepared, command!, fake.port, { env: limits, ...suppliers })
    onTestFinished(() => offline.stopDaemon())
    return [offline.patch]
  })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `relogin-${name}.png`) })
  }
  onTestFailed(() => shoot('failed'))
  await newChat(page)
  const card = page.locator(cards)
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Claude' }).click({ timeout: HOST_MS })
  const write = async (text: string, how = 'Enter') => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press(how)
  }
  const scroll = card.locator('[data-conversation-scroll]')
  const failures = scroll.locator('[role=status]', { hasText: 'This turn did not finish' })
  return { key, fake, page, sandbox, card, scroll, failures, write, shoot }
}

it.skipIf(!isEnabled)('goes on in the same conversation once a key is there that was missing', { timeout: 5 * TURN_MS }, async () => {
  const { key, fake, page, sandbox, card, scroll, failures, write, shoot } = await openChat()
  await card.getByRole('menuitemradio', { name: /Official/u }).click()
  await card.getByRole('menuitemradio', { name: /Sonnet/u }).first().click()
  await page.keyboard.press('Escape')
  await write('Say hello')
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  await failures.waitFor({ timeout: TURN_MS })
  await failures.getByText('that restarts the agent and stops its background commands').waitFor()
  const notice = card.locator('[data-agent-dock]', { hasText: 'This CLI is not signed in' })
  await notice.waitFor()
  await shoot('signed-out')
  expect(fake.seen).toEqual([])
  const project = join(sandbox.home, 'documents', 'OpenAtelier Alpha', 'default-workspace', '.claude')
  mkdirSync(project, { recursive: true })
  const useKey = (value: string) => {
    writeFileSync(join(project, 'settings.json'), JSON.stringify({
      env: { ANTHROPIC_AUTH_TOKEN: value, ANTHROPIC_BASE_URL: `http://127.0.0.1:${String(fake.port)}` },
    }))
  }
  useKey(key)
  await write('Say hello again')
  await scroll.getByText(/^ok$/u).waitFor({ timeout: TURN_MS })
  // The check of the account still sees no sign-in, but the answer says that there is one.
  await notice.waitFor({ state: 'hidden', timeout: TURN_MS })
  await shoot('signed-in')
  // What came before stays, once.
  expect(await scroll.getByText('Say hello', { exact: true }).count()).toBe(1)
  expect(await failures.count()).toBe(1)
  expect(fake.seen.every(request => request.isKeyed)).toBe(true)
  // Refused again, it is told again.
  useKey('expired-key')
  await delay(SETTINGS_MS)
  await write('And now')
  await expect.poll(() => failures.count(), { timeout: TURN_MS }).toBe(2)
  await notice.waitFor()
  await shoot('signed-out-again')
})

it.skipIf(!isEnabled)('goes on in the same conversation once a wrong key is replaced, and sends nothing twice', { timeout: 6 * TURN_MS }, async () => {
  const { key, fake, page, sandbox, card, scroll, failures, write, shoot } = await openChat('wrong-key')
  await card.getByRole('menuitemradio', { name: 'Fake' }).click()
  await card.getByRole('menuitemradio', { name: 'Fake model' }).click()
  await page.keyboard.press('Escape')
  await write('LATE')
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  await card.locator('[data-phase=running]').waitFor({ timeout: TURN_MS })
  // The daemon sends what waits by itself once the turn failed, and it fails for the same key.
  await write('This one waited', 'Control+Enter')
  await expect.poll(() => failures.count(), { timeout: TURN_MS }).toBe(2)
  await failures.last().getByText('The key of this model provider is wrong or has expired').waitFor()
  await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
  await shoot('refused')
  // As the settings write a key the user corrected.
  writeFileSync(join(sandbox.env.DSH_HOME!, '.credentials.yaml'), `version: 1\nrefs:\n  ${keyVariable}: ${key}\n`, { mode: 0o600 })
  await delay(CREDENTIALS_MS)
  await write('Say hello')
  await scroll.getByText(/^ok$/u).waitFor({ timeout: TURN_MS })
  await write('And once more')
  await expect.poll(() => scroll.getByText(/^ok$/u).count(), { timeout: TURN_MS }).toBe(2)
  await shoot('key-replaced')
  expect(await failures.count()).toBe(2)
  for (const text of ['LATE', 'This one waited', 'Say hello', 'And once more']) {
    expect(await scroll.getByText(text, { exact: true }).count(), text).toBe(1)
    expect(fake.seen.at(-1)!.users.filter(sent => sent.trim() === text).length, text).toBe(1)
  }
})

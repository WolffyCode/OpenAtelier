/**
 * Optional: a connection whose own command did not work goes on without a restart once it does. The command is a script that
 * starts the real `claude`, which reaches only a scripted endpoint of this machine (support/fake-anthropic.ts), so the run
 * costs nothing and uses no account. Runs with OA_REAL_CLAUDE=1.
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { fakeAnthropic, realClaude, useOfflineClaude } from '../../agent-claude/tests/support/fake-anthropic.ts'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const command = realClaude()
const isEnabled = process.env.OA_REAL_CLAUDE === '1' && command !== undefined
const shots = process.env.OA_AGENT_SHOTS
const TURN_MS = 60_000
const HOST_MS = 60_000

/** A window whose Claude starts on a connection with a command that does not work yet, and its one card. */
async function openBroken() {
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeAnthropic(key)
  onTestFinished(() => fake.close())
  const files = { broken: '', log: '' }
  const { page } = await openCanvas('script', 'dark', [], (prepared) => {
    const directory = join(prepared.home, 'launcher')
    const configDirectory = join(directory, 'config')
    mkdirSync(configDirectory, { recursive: true, mode: 0o700 })
    files.broken = join(directory, 'broken')
    files.log = join(directory, 'asked.log')
    writeFileSync(files.broken, '')
    const launcher = join(directory, 'launch')
    writeFileSync(launcher, `#!/bin/sh
echo "$1" >> '${files.log}'
if [ -e '${files.broken}' ]; then echo 'launcher: the device key was not found' >&2; exit 1; fi
export ANTHROPIC_BASE_URL='http://127.0.0.1:${String(fake.port)}' ANTHROPIC_AUTH_TOKEN='${key}'
exec '${join(prepared.home, 'claude-bin', 'claude')}' "$@"
`)
    chmodSync(launcher, 0o700)
    const suppliers = JSON.stringify([{
      id: 'work', label: 'Work', launch: { command: launcher, configDirectory }, models: [{ id: 'fake-model', label: 'Fake model' }],
    }])
    const offline = useOfflineClaude(prepared, command!, fake.port, {
      env: { CLAUDE_CODE_MAX_RETRIES: '1' }, suppliers: `${suppliers}\n    defaultSupplier: work`,
    })
    onTestFinished(() => offline.stopDaemon())
    return [offline.patch]
  })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `launcher-${name}.png`) })
  }
  onTestFailed(() => shoot('failed'))
  await newChat(page)
  const card = page.locator(cards)
  await card.locator('[data-model-picker]').click()
  await card.getByRole('menuitemradio', { name: 'Claude' }).click({ timeout: HOST_MS })
  const work = card.getByRole('menuitemradio', { name: /Work/u })
  await expect.poll(() => work.getAttribute('title'), { timeout: HOST_MS }).toContain('Its command did not answer')
  await card.getByText('Its command did not answer', { exact: false }).waitFor()
  const checks = () => existsSync(files.log) ? readFileSync(files.log, 'utf8').split('\n').filter(line => line === '--version').length : 0
  const mend = () => { rmSync(files.broken) }
  /** Starts on the connection although it is broken, with a message. */
  const send = async (text: string) => {
    await work.click()
    await card.getByRole('menuitemradio', { name: 'Fake model' }).click()
    await page.keyboard.press('Escape')
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
    await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  }
  return { page, fake, card, work, checks, mend, send, shoot }
}

it.skipIf(!isEnabled)('has a command looked at again by the refresh, and by opening the picker once it was mended', { timeout: 5 * TURN_MS }, async () => {
  const { page, card, work, checks, mend, shoot } = await openBroken()
  await shoot('broken')
  const before = checks()
  await card.getByRole('button', { name: 'Check again' }).click()
  await expect.poll(checks, { timeout: TURN_MS }).toBeGreaterThan(before)
  await expect.poll(() => work.getAttribute('title')).toContain('Its command did not answer')
  await work.click()
  await card.getByRole('menuitemradio', { name: 'Fake model' }).click()
  await page.keyboard.press('Escape')
  mend()
  await card.locator('[data-model-picker]').click()
  await expect.poll(() => work.getAttribute('title'), { timeout: TURN_MS }).not.toContain('Its command did not answer')
  await shoot('mended')
  // Found in order, it is not asked each time.
  const settled = checks()
  await page.keyboard.press('Escape')
  await card.locator('[data-model-picker]').click()
  await card.getByRole('menuitemradio', { name: 'Claude' }).waitFor()
  await page.keyboard.press('Escape')
  expect(checks()).toBe(settled)
})

it.skipIf(!isEnabled)('sends over a command that was mended since it was looked at, without a restart', { timeout: 5 * TURN_MS }, async () => {
  const { page, card, mend, send, shoot } = await openBroken()
  const supplier = card.locator('[data-model-picker]')
  mend()
  await send('Say hello')
  await card.locator('[data-conversation-scroll]').getByText(/^ok$/u).waitFor({ timeout: TURN_MS })
  // The model button names the current connection; the model name shows a remaining failure.
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(() => supplier.getAttribute('title'), { timeout: TURN_MS }).toContain('Work')
  await expect.poll(() => supplier.locator('b').getAttribute('data-failed'), { timeout: TURN_MS }).toBe('false')
  await shoot('sent')
})

it.skipIf(!isEnabled)('says in the command\'s own words why it does not start, and goes to no other connection', { timeout: 5 * TURN_MS }, async () => {
  const { page, fake, card, mend, send, shoot } = await openBroken()
  await send('Say hello')
  await card.getByText('launcher: the device key was not found').first().waitFor({ timeout: TURN_MS })
  await shoot('own-words')
  // The agent's own account would reach the same endpoint, without the key.
  expect(fake.seen).toEqual([])
  mend()
  await card.locator(editor).click()
  await page.keyboard.insertText('Say hello again')
  await page.keyboard.press('Enter')
  await card.locator('[data-conversation-scroll]').getByText(/^ok$/u).waitFor({ timeout: TURN_MS })
  expect(fake.seen.every(({ isKeyed }) => isKeyed)).toBe(true)
})

/**
 * Optional: what the window says when the model's endpoint fails the real `codex` command: a rate limit, a server error,
 * no more answer, a dropped connection and a refused key. Codex reaches only the scripted endpoint on 127.0.0.1
 * (support/offline-codex.ts), so the run costs nothing and uses no account. Runs with OA_REAL_CODEX=1.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'
import { fakeResponses } from './support/fake-responses.ts'
import { offlineConfig, realCodex, signedOutConfig, useOfflineCodex } from './support/offline-codex.ts'

const command = realCodex()
const isEnabled = process.env.OA_REAL_CODEX === '1' && command !== undefined
const shots = process.env.OA_AGENT_SHOTS
/** One retry, and ten seconds without more of an answer before Codex gives up, so a failure shows within a minute. */
const limits = { request_max_retries: 1, stream_max_retries: 1, stream_idle_timeout_ms: 10_000 }
const TURN_MS = 90_000
const HOST_MS = 60_000

type Window = Awaited<ReturnType<typeof openCanvas>>['page']

/** @returns Sends a message from the card's input. */
function writerOf(page: Window, card: ReturnType<Window['locator']>) {
  return async (text: string) => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
  }
}

it.skipIf(!isEnabled)('says what went wrong when the endpoint limits, fails, stops answering, drops or refuses the key', { timeout: 10 * TURN_MS }, async () => {
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key])
  onTestFinished(() => fake.close())
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const offline = useOfflineCodex(sandbox, command!, fake.port, key, offlineConfig(fake.port, limits))
    // Registered before the Host starts, so it runs after the Host stopped.
    onTestFinished(() => offline.stopDaemon())
    return [offline.patch]
  })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `codex-errors-${name}.png`) })
  }
  onTestFailed(() => shoot('failed'))
  await newChat(page)
  const card = page.locator(cards).last()
  const write = writerOf(page, card)
  const settled = async () => {
    await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
    await card.getByText('Running', { exact: true }).waitFor({ state: 'hidden', timeout: TURN_MS })
  }
  await card.locator(editor).click()
  await page.keyboard.press('Meta+Shift+Enter')
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Codex' }).click({ timeout: HOST_MS })
  await card.getByRole('menuitemradio', { name: 'Official' }).click()
  await card.getByPlaceholder('Search models').fill('5.5')
  await card.getByRole('menuitemradio', { name: /5\.5/u }).first().click()
  await card.getByRole('menuitemradio', { name: /low/iu }).click()
  await page.keyboard.press('Escape')
  await write('SAY first')
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  const scroll = card.locator('[data-conversation-scroll]')
  await scroll.getByText('first', { exact: true }).waitFor({ timeout: TURN_MS })
  await settled()

  const said: string[] = []
  const tell = async (failure: string) => {
    const before = fake.seen.length
    await write(`FAIL ${failure}`)
    await scroll.getByText(`FAIL ${failure}`, { exact: true }).waitFor({ timeout: TURN_MS })
    await expect.poll(() => fake.seen.length, { timeout: TURN_MS }).toBeGreaterThan(before)
    await settled()
    await shoot(failure)
    const text = await scroll.innerText()
    said.push(`== FAIL ${failure}\n${text.slice(text.lastIndexOf(`FAIL ${failure}`))}`)
  }
  const told = {
    429: 'Requests are being limited', 500: 'The model service had an error', timeout: 'The model did not answer in time',
    drop: 'The connection to the model service was lost', cut: 'The connection to the model service was lost',
    401: 'The key of this model provider is wrong or has expired',
  }
  for (const failure of ['429', '500', 'timeout', 'drop', 'cut', '401'] as const) {
    const before = await scroll.getByText('This turn failed').count()
    await tell(failure)
    expect(await scroll.getByText('This turn failed').count()).toBe(before + 1)
    const row = scroll.locator('[role=status]', { hasText: 'This turn failed' }).last()
    expect(await row.innerText()).toContain(told[failure])
  }
  // The turn ran no tool, whatever the daemon made of the new connections.
  expect(await scroll.getByText('Called tools').count()).toBe(0)
  await scroll.getByText('Show the original message').last().click()
  await scroll.getByText('Incorrect API key provided').last().waitFor()
  await shoot('401-opened')
  if (shots !== undefined) writeFileSync(join(shots, 'codex-errors-said.txt'), said.join('\n\n'))
  // After them the conversation goes on.
  await write('SAY again')
  await scroll.getByText('again', { exact: true }).waitFor({ timeout: TURN_MS })
  await settled()
  await shoot('after')
  expect(fake.seen.every(request => request.key === key)).toBe(true)
})

it.skipIf(!isEnabled)('says that the user\'s own account is not signed in when a message fails for it', { timeout: 3 * TURN_MS }, async () => {
  const fake = await fakeResponses([])
  onTestFinished(() => fake.close())
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const offline = useOfflineCodex(sandbox, command!, fake.port, 'unused', signedOutConfig(fake.port))
    onTestFinished(() => offline.stopDaemon())
    return [offline.patch]
  })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `codex-login-${name}.png`) })
  }
  onTestFailed(() => shoot('failed'))
  await newChat(page)
  const card = page.locator(cards).last()
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Codex' }).click({ timeout: HOST_MS })
  await card.getByRole('menuitemradio', { name: 'Official' }).click()
  await shoot('official')
  await card.getByPlaceholder('Search models').fill('5.5')
  await card.getByRole('menuitemradio', { name: /5\.5/u }).first().click()
  await page.keyboard.press('Escape')
  await card.locator(editor).click()
  await page.keyboard.insertText('Say hello')
  await page.keyboard.press('Enter')
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  const scroll = card.locator('[data-conversation-scroll]')
  await scroll.getByText('Not signed in, or the key in the settings is wrong').waitFor({ timeout: TURN_MS })
  await shoot('failed-turn')
  if (shots !== undefined) writeFileSync(join(shots, 'codex-login-said.txt'), await scroll.innerText())
})

it.skipIf(!isEnabled)('goes on in the same conversation once the user signed in anew', { timeout: 4 * TURN_MS }, async () => {
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key])
  onTestFinished(() => fake.close())
  let signIn: (value: string) => void = () => {}
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const offline = useOfflineCodex(sandbox, command!, fake.port, 'unused', signedOutConfig(fake.port))
    onTestFinished(() => offline.stopDaemon())
    signIn = offline.signIn
    signIn('wrong-key')
    return [offline.patch]
  })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `codex-relogin-${name}.png`) })
  }
  onTestFailed(() => shoot('failed'))
  await newChat(page)
  const card = page.locator(cards)
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Codex' }).click({ timeout: HOST_MS })
  await card.getByRole('menuitemradio', { name: 'Official' }).click()
  await card.getByPlaceholder('Search models').fill('5.5')
  await card.getByRole('menuitemradio', { name: /5\.5/u }).first().click()
  await page.keyboard.press('Escape')
  const write = writerOf(page, card)
  await write('SAY first')
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  const scroll = card.locator('[data-conversation-scroll]')
  const failures = scroll.locator('[role=status]', { hasText: 'This turn failed' })
  await failures.getByText('The key of this model provider is wrong or has expired').waitFor({ timeout: TURN_MS })
  await shoot('refused')
  signIn(key)
  await write('SAY second')
  await scroll.getByText('second', { exact: true }).waitFor({ timeout: TURN_MS })
  await shoot('signed-in')
  expect(await failures.count()).toBe(1)
  expect(await scroll.getByText('SAY first', { exact: true }).count()).toBe(1)
  expect(fake.seen.at(-1)!.users.filter(text => text.startsWith('SAY '))).toEqual(['SAY first', 'SAY second'])
})

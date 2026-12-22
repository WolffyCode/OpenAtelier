/**
 * Optional: what the window says when the model's endpoint fails the real `claude` command: a refused key, a rate limit,
 * a server error, no answer and a connection dropped before or in the middle of the answer. The endpoint is a script on
 * 127.0.0.1 (support/fake-anthropic.ts) and the command may reach nothing else, so the run costs nothing and uses no
 * account. Runs with OA_REAL_CLAUDE=1.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { fakeAnthropic, writeOfflineClaude } from '../../agent-claude/tests/support/fake-anthropic.ts'
import { claudeEnvironment } from '../../agent-claude/tests/support/glm-relay.ts'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'
import { stopLeftDaemon } from '../../paseo-runtime/tests/support/left-daemon.ts'

/** @returns The real command on the PATH, or undefined when there is none. */
function realClaude(): string | undefined {
  try {
    return execFileSync('/usr/bin/which', ['claude'], { encoding: 'utf8' }).trim() || undefined
  } catch {
    // `which` exits non-zero when there is no such command, which only means the run is skipped.
    return undefined
  }
}

const command = realClaude()
const isEnabled = process.env.OA_REAL_CLAUDE === '1' && command !== undefined
const shots = process.env.OA_AGENT_SHOTS
const keyVariable = 'OA_FAKE_ANTHROPIC_KEY'
/** One retry, and ten seconds before a request with no answer is given up, so a failure shows within a minute. */
const limits = { CLAUDE_CODE_MAX_RETRIES: '1', API_TIMEOUT_MS: '10000' }
const TURN_MS = 90_000
const HOST_MS = 60_000

it.skipIf(!isEnabled)('says what went wrong when the endpoint refuses the key, limits, fails, does not answer or drops', { timeout: 10 * TURN_MS }, async () => {
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeAnthropic(key)
  onTestFinished(() => fake.close())
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const { home, env } = sandbox
    const bin = join(home, 'claude-bin')
    const claude = join(home, 'claude')
    mkdirSync(bin, { mode: 0o700 })
    mkdirSync(claude, { mode: 0o700 })
    writeOfflineClaude(bin, command!, fake.port)
    env.PATH = `${bin}:${env.PATH ?? ''}`
    env[keyVariable] = key
    const local = '127.0.0.1,localhost'
    const settings = { env: { ...claudeEnvironment(claude), ...limits, NO_PROXY: local, no_proxy: local } }
    const patch = join(home, 'fake.patch.yml')
    writeFileSync(patch, `- id: oa-paseo-runtime
  config:
    providers:
      claude: ${JSON.stringify(settings)}
- id: oa-agent-claude
  config:
    configDirectory: ${JSON.stringify(claude)}
    suppliers:
      - id: fake
        label: Fake
        baseUrl: ${JSON.stringify(`http://127.0.0.1:${String(fake.port)}`)}
        credential: ${keyVariable}
        models: [{ id: fake-model, label: Fake model, strengths: [] }]
`, { mode: 0o600 })
    // Registered before the Host starts, so it runs after the Host stopped.
    onTestFinished(() => stopLeftDaemon(env))
    return [patch]
  })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `errors-${name}.png`) })
  }
  onTestFailed(() => shoot('failed'))
  await newChat(page)
  const card = page.locator(cards).last()
  const write = async (text: string) => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
  }
  const settled = async () => {
    await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
    await card.getByText('Running', { exact: true }).waitFor({ state: 'hidden', timeout: TURN_MS })
  }
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Claude' }).click({ timeout: HOST_MS })
  // Signed out of the user's own account, Claude Code still runs on a connection with a key of its own.
  await card.getByRole('menuitemradio', { name: /Official/u }).getByText('Not signed in. Sign in from a terminal').waitFor({ timeout: HOST_MS })
  await shoot('suppliers')
  await card.getByRole('menuitemradio', { name: 'Fake' }).click()
  await card.getByRole('menuitemradio', { name: 'Fake model' }).click()
  await page.keyboard.press('Escape')
  await write('Say hello')
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  const scroll = card.locator('[data-conversation-scroll]')
  await scroll.getByText(/^ok$/u).waitFor({ timeout: TURN_MS })
  await settled()

  const said: string[] = []
  const tell = async (failure: string) => {
    const before = fake.seen.length
    await write(`FAIL ${failure}`)
    await card.locator('[data-phase=running]').waitFor({ timeout: TURN_MS })
    await settled()
    await shoot(failure)
    const text = await scroll.innerText()
    said.push(`== FAIL ${failure}\n${text.slice(text.lastIndexOf(`FAIL ${failure}`))}`)
    expect(fake.seen.slice(before).some(request => request.script === failure)).toBe(true)
  }
  for (const failure of ['429', '500', 'timeout', 'drop', 'cut']) await tell(failure)
  // After them the conversation goes on.
  const answered = await scroll.getByText(/^ok$/u).count()
  await write('Say hello again')
  await expect.poll(() => scroll.getByText(/^ok$/u).count(), { timeout: TURN_MS }).toBe(answered + 1)
  await settled()
  await shoot('after')
  // Last, as Claude Code takes a refused key as being signed out and asks nothing more of the endpoint after it.
  await tell('401')
  if (shots !== undefined) writeFileSync(join(shots, 'errors-said.txt'), said.join('\n\n'))
  expect(fake.seen.every(request => request.isKeyed)).toBe(true)
})

it.skipIf(!isEnabled)('says the user\'s own account is not signed in and to sign in from a terminal', { timeout: 3 * TURN_MS }, async () => {
  // Nothing answers here: a Claude directory of its own, signed in nowhere, and only an unused port to reach.
  const fake = await fakeAnthropic(`fake-${randomBytes(8).toString('hex')}`)
  onTestFinished(() => fake.close())
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const { home, env } = sandbox
    const bin = join(home, 'claude-bin')
    const claude = join(home, 'claude')
    mkdirSync(bin, { mode: 0o700 })
    mkdirSync(claude, { mode: 0o700 })
    writeOfflineClaude(bin, command!, fake.port)
    env.PATH = `${bin}:${env.PATH ?? ''}`
    const patch = join(home, 'signed-out.patch.yml')
    writeFileSync(patch, `- id: oa-paseo-runtime
  config:
    providers:
      claude: ${JSON.stringify({ env: claudeEnvironment(claude) })}
- id: oa-agent-claude
  config:
    configDirectory: ${JSON.stringify(claude)}
`, { mode: 0o600 })
    onTestFinished(() => stopLeftDaemon(env))
    return [patch]
  })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `login-${name}.png`) })
  }
  onTestFailed(() => shoot('failed'))
  await newChat(page)
  const card = page.locator(cards).last()
  await card.locator('[data-column=cli]').click()
  const row = card.getByRole('menuitemradio', { name: 'Claude' })
  await expect.poll(() => row.getAttribute('title'), { timeout: HOST_MS }).toBe('This CLI is not signed in. Sign in from a terminal')
  expect(await row.isDisabled()).toBe(true)
  await shoot('signed-out')
  expect(fake.seen).toEqual([])
})

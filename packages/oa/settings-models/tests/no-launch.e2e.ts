/**
 * The commands the user has providers started by are left alone until the user has one do something: they may be launchers
 * that go online with the user's account. The whole window runs on stand-ins that keep a note of every start.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, it } from 'vitest'
import { reclaudeIn } from '../../agent-claude/tests/support/fake-reclaude.ts'
import { newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

/** The daemon starts and looks for the commands. */
const DAEMON_MS = 60_000
/** For whatever would be started once everything is there. */
const QUIET_MS = 5_000
const models = [{ id: 'opus', label: 'Opus' }]
type Page = Awaited<ReturnType<typeof openCanvas>>['page']

/** A window with two organizations of reclaude, and a provider of Claude and of Codex that is started by a command. */
async function openWindow() {
  const started = { reclaude: (): string[] => [], strays: (): string[] => [], others: (): string[] => [], own: (): string => '' }
  let revoke = (): void => {}
  const row = (id: string, config: object) => ({ id, config })
  const plugins: { id: string; config: object }[] = []
  const window = await openCanvas('fixed', 'dark', plugins, ({ home, env }) => {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    const { command, has, keeps, calls, strays } = reclaudeIn(home)
    has([{ org_id: 'ONE', device_id: 'dev-1' }, { org_id: 'TWO', device_id: 'dev-2' }])
    revoke = () => { has([{ org_id: 'ONE', device_id: 'dev-1', revoked: true }]) }
    const notes = (name: string) => join(home, `${name}-calls`)
    const write = (name: string, answers: string) => {
      writeFileSync(notes(name), '')
      writeFileSync(join(bin, name), `#!/bin/sh\necho "$*" >> '${notes(name)}'\n${answers}\nexit 1\n`, { mode: 0o700 })
      return join(bin, name)
    }
    // The CLI itself, on the user's own account, is looked at by the daemon.
    write('claude', 'case "$1" in --version) echo "2.1.360 (Claude Code)"; exit 0;; auth) echo \'{"loggedIn": true}\'; exit 0;; esac')
    write('codex', 'case "$1" in --version) echo "codex-cli 0.177.4"; exit 0;; esac')
    const launched = (name: string) => {
      const configDirectory = join(home, `${name}-files`)
      mkdirSync(configDirectory)
      return { id: name, label: name, launch: { command: write(name, ''), arguments: ['--account', '7'], configDirectory }, models }
    }
    plugins.push(
      row('oa-agent-claude', { suppliers: [launched('claude-by-command')], defaultSupplier: 'claude-by-command' }),
      row('oa-agent-codex', { suppliers: [launched('codex-by-command')], defaultSupplier: 'codex-by-command' }),
      row('oa-agent-reclaude', { suppliers: [
        { id: 'one', label: 'Team one', organization: 'ONE', directory: keeps('dev-1', 'ONE'), models },
        { id: 'two', label: 'Team two', organization: 'TWO', directory: keeps('dev-2', 'TWO'), models },
      ], defaultSupplier: 'one' }),
    )
    // By its name, as it is installed.
    writeFileSync(join(bin, 'reclaude'), `#!/bin/sh\nexec '${command}' "$@"\n`, { mode: 0o700 })
    env.PATH = [bin, env.PATH].join(delimiter)
    const read = (name: string) => readFileSync(notes(name), 'utf8')
    Object.assign(started, {
      reclaude: calls, strays, own: () => read('claude'),
      others: () => ['claude-by-command', 'codex-by-command'].flatMap(name => read(name).split('\n').filter(line => line !== '')),
    })
    return []
  })
  /** The daemon has looked at the CLIs, and what might have followed had its time. */
  const settle = async () => {
    await expect.poll(started.own, { timeout: DAEMON_MS }).toContain('--version')
    await window.page.waitForTimeout(QUIET_MS)
  }
  const nothingStarted = async () => {
    await settle()
    expect([started.reclaude(), started.strays(), started.others()]).toEqual([[], [], []])
  }
  return { ...window, started, revoke: () => { revoke() }, settle, nothingStarted }
}

const panelOf = (page: Page) => page.locator('[data-shortcut-modal=settings]')
/** Opens the pages of the CLIs. */
async function openModels(page: Page) {
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).click()
  await panelOf(page).locator('[data-oa-settings-row="page/models"]').click()
  return panelOf(page)
}
/** Goes from the list of CLIs to one of their providers. */
async function openProvider(page: Page, cli: string, provider: string) {
  await panelOf(page).locator(`[data-cli="${cli}"]`).getByRole('button', { name: cli, exact: true }).click()
  const card = panelOf(page).locator(`[data-provider="${provider}"]`)
  await card.waitFor()
  return card
}

it('starts no command of a provider for opening the window', { timeout: 4 * DAEMON_MS }, async () => {
  const { restart, nothingStarted } = await openWindow()
  await nothingStarted()
  await restart()
  await nothingStarted()
})

it('starts no command of a provider for opening the settings, their pages and a provider', { timeout: 4 * DAEMON_MS }, async () => {
  const { page, nothingStarted } = await openWindow()
  const panel = await openModels(page)
  const rows = await panel.getByRole('treeitem').evaluateAll(items => items.map(item => item.getAttribute('data-oa-settings-row') ?? ''))
  for (const key of rows.filter(name => name.startsWith('page/'))) await panel.locator(`[data-oa-settings-row="${key}"]`).click()
  await panel.locator('[data-oa-settings-row="page/models"]').click()
  const card = await openProvider(page, 'reclaude', 'one')
  await nothingStarted()
  await card.locator('h4').click()
  await panel.getByRole('textbox', { name: 'Resource path' }).waitFor()
  await nothingStarted()
})

it('starts no command of a provider for opening the list of CLIs and choosing among them', { timeout: 4 * DAEMON_MS }, async () => {
  const { page, nothingStarted } = await openWindow()
  await newChat(page)
  // A stand-in for Codex is no server the daemon could ask for its models, so it is only listed.
  for (const name of ['reclaude', 'Claude']) {
    await page.locator('[data-model-picker]').click()
    const cli = page.getByRole('menuitemradio', { name, exact: true })
    await expect.poll(() => cli.isEnabled(), { timeout: DAEMON_MS }).toBe(true)
    await cli.click()
    await page.getByRole('menuitemradio', { name: 'Opus', exact: true }).first().click()
    await page.keyboard.press('Escape')
  }
  await nothingStarted()
})

it('starts no command of a provider for a new conversation, nor for the commands offered in it', { timeout: 4 * DAEMON_MS }, async () => {
  const { page, nothingStarted } = await openWindow()
  await newChat(page)
  await nothingStarted()
  await page.keyboard.insertText('/')
  await nothingStarted()
})

it('starts reclaude when the user asks whether it works, and asks it once for a message', { timeout: 4 * DAEMON_MS }, async () => {
  const { page, started, settle, revoke } = await openWindow()
  await settle()
  await openModels(page)
  await (await openProvider(page, 'reclaude', 'two')).locator('h4').click()
  await panelOf(page).getByRole('button', { name: 'See if it works' }).click()
  await panelOf(page).getByText('It works: reclaude 2.1.360, signed in').waitFor()
  expect(started.reclaude().toSorted()).toEqual(['--org TWO cli --version', '--org TWO cli auth status', 'status --check --json'])
  await page.keyboard.press('Escape')
  await panelOf(page).waitFor({ state: 'detached' })
  // One answer tells of every organization for a few seconds.
  await page.waitForTimeout(QUIET_MS + 1_000)
  revoke()
  await newChat(page)
  await page.locator('[data-model-picker]').click()
  await page.getByRole('menuitemradio', { name: 'reclaude', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Opus', exact: true }).first().click()
  await page.keyboard.press('Escape')
  // It is held back, so the input keeps it.
  await page.keyboard.insertText('hello')
  await page.keyboard.press('Enter')
  await page.getByText(/may no longer use this organization/u).first().waitFor()
  expect([started.reclaude().slice(3), started.strays(), started.others()]).toEqual([['status --check --json'], [], []])
})

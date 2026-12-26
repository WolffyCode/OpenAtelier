/**
 * The commands the user has providers started by are only asked their version, which the daemon does of every CLI it lists for
 * agents, until the user has one do something: they may be launchers that go online with the user's account. The whole window
 * runs on stand-ins that keep a note of every start.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, it } from 'vitest'
import { newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

/** The daemon starts and looks for the commands. */
const DAEMON_MS = 60_000
/** For whatever would be started once everything is there. */
const QUIET_MS = 5_000
const models = [{ id: 'opus', label: 'Opus' }]
type Page = Awaited<ReturnType<typeof openCanvas>>['page']

/** A window with a provider of Claude and one of Codex that is started by a command. */
async function openWindow() {
  const started = { others: (): string[] => [], own: (): string => '' }
  const row = (id: string, config: object) => ({ id, config })
  const plugins: { id: string; config: object }[] = []
  const window = await openCanvas('own', 'dark', plugins, ({ home, env }) => {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    const notes = (name: string) => join(home, `${name}-calls`)
    const write = (name: string, answers: string) => {
      writeFileSync(notes(name), '')
      writeFileSync(join(bin, name), `#!/bin/sh\necho "$*" >> '${notes(name)}'\n${answers}\nexit 1\n`, { mode: 0o700 })
      return join(bin, name)
    }
    // The CLI itself, on the user's own account, is looked at by the daemon.
    const says = 'case "$1" in --version) echo "2.1.360 (Claude Code)"; exit 0;; esac'
    write('claude', says)
    write('codex', 'case "$1" in --version) echo "codex-cli 0.177.4"; exit 0;; esac')
    const launched = (name: string) => {
      const configDirectory = join(home, `${name}-files`)
      mkdirSync(configDirectory)
      return { id: name, label: name, launch: { command: write(name, `shift 2\n${says}`), arguments: ['--account', '7'], configDirectory }, models }
    }
    plugins.push(
      row('oa-agent-claude', { suppliers: [launched('claude-by-command')], defaultSupplier: 'claude-by-command' }),
      row('oa-agent-codex', { suppliers: [launched('codex-by-command')], defaultSupplier: 'codex-by-command' }),
    )
    env.PATH = [bin, env.PATH].join(delimiter)
    const read = (name: string) => readFileSync(notes(name), 'utf8')
    Object.assign(started, {
      own: () => read('claude'),
      others: () => ['claude-by-command', 'codex-by-command'].flatMap(name => read(name).split('\n').filter(line => line !== '' && !line.endsWith('--version'))),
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
    expect(started.others()).toEqual([])
    // Nor is the CLI itself asked who is signed in to it.
    expect(started.own()).not.toMatch(/auth|login/u)
  }
  return { ...window, started, settle, nothingStarted }
}

const panelOf = (page: Page) => page.locator('[data-shortcut-modal=settings]')
/** Opens the pages of the CLIs. */
async function openModels(page: Page) {
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).click()
  await panelOf(page).locator('[data-oa-settings-row="page/models"]').click()
  return panelOf(page)
}
/** Goes from the list of CLIs to a provider of Claude. */
async function openProvider(page: Page, provider: string) {
  await panelOf(page).locator('[data-cli="claude-code"]').getByRole('button', { name: 'Claude', exact: true }).click()
  const card = panelOf(page).locator(`[data-provider="${provider}"]`)
  await card.waitFor()
  return card
}

it('only asks the command of a provider its version for opening the window', { timeout: 4 * DAEMON_MS }, async () => {
  const { restart, nothingStarted } = await openWindow()
  await nothingStarted()
  await restart()
  await nothingStarted()
})

it('only asks the command of a provider its version for opening the settings, their pages and a provider', { timeout: 4 * DAEMON_MS }, async () => {
  const { page, nothingStarted } = await openWindow()
  const panel = await openModels(page)
  const rows = await panel.getByRole('treeitem').evaluateAll(items => items.map(item => item.getAttribute('data-oa-settings-row') ?? ''))
  for (const key of rows.filter(name => name.startsWith('page/'))) await panel.locator(`[data-oa-settings-row="${key}"]`).click()
  await panel.locator('[data-oa-settings-row="page/models"]').click()
  const card = await openProvider(page, 'claude-by-command')
  await nothingStarted()
  await card.locator('h4').click()
  await panel.getByRole('textbox', { name: 'Settings folder' }).waitFor()
  await nothingStarted()
})

it('only asks the command of a provider its version for opening the list of CLIs and choosing among them', { timeout: 4 * DAEMON_MS }, async () => {
  const { page, nothingStarted } = await openWindow()
  await newChat(page)
  // A stand-in for Codex is no server the daemon could ask for its models, so it is only listed.
  await page.locator('[data-model-picker]').click()
  const cli = page.getByRole('menuitemradio', { name: 'Claude', exact: true })
  await expect.poll(() => cli.isEnabled(), { timeout: DAEMON_MS }).toBe(true)
  await cli.click()
  await page.getByRole('menuitemradio', { name: 'Opus', exact: true }).first().click()
  await page.keyboard.press('Escape')
  await nothingStarted()
})

it('only asks the command of a provider its version for a new conversation, nor for the commands offered in it', { timeout: 4 * DAEMON_MS }, async () => {
  const { page, nothingStarted } = await openWindow()
  await newChat(page)
  await nothingStarted()
  await page.keyboard.insertText('/')
  await nothingStarted()
})

it('only asks the command of a provider its version when the user asks whether it is there', { timeout: 4 * DAEMON_MS }, async () => {
  const { page, nothingStarted } = await openWindow()
  await openModels(page)
  await (await openProvider(page, 'claude-by-command')).locator('h4').click()
  await panelOf(page).getByRole('button', { name: 'See if it is there' }).click()
  await panelOf(page).getByText('The command and the folder are there').waitFor()
  await nothingStarted()
})

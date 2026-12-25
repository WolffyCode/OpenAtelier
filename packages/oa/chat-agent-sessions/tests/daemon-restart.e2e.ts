/** The agents of the private daemon stay available across restarts of the Host, whatever the last one left behind. */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, it } from 'vitest'
import { newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

/** The daemon starts and looks for the commands. */
const DAEMON_MS = 60_000

/** Claude beside an agent that is always there, so the input stays when Claude cannot be used. */
const directory = { id: 'oa-agent-directory', config: { agents: [
  { id: 'fixture-agent', label: 'Stand-in' }, { id: 'claude-code', label: 'Claude', icon: 'claude' },
] } }

type Lock = Record<string, unknown> & { pid: number; startedAt: string }

/** A window with a new conversation, whose `claude` command only tells its version and that it is signed in. */
async function openWindow() {
  const window = await openCanvas('fixed', 'dark', [directory], ({ home, env }) => {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'claude'), `#!/bin/sh
case "$1" in --version) echo "2.1.353 (Claude Code)"; exit 0;; auth) echo '{"loggedIn": true}'; exit 0;; esac
exit 1
`, { mode: 0o700 })
    env.PATH = [bin, env.PATH].join(delimiter)
    return []
  })
  const { page, sandbox } = window
  await newChat(page)
  const daemonHome = join(sandbox.env.OA_DATA_ROOT ?? '', 'paseo')
  const lockFile = join(daemonHome, 'paseo.pid')
  const readLock = () => JSON.parse(readFileSync(lockFile, 'utf8')) as Lock
  /** Written into the same file: the daemon watches that it is still there. */
  const writeLock = (lock: object) => { writeFileSync(lockFile, JSON.stringify(lock)) }
  /** Leaves the daemon as one that started while another one still held its private channel: it names none. */
  const forgetChannel = () => {
    const { ownerEndpoint: _, ...rest } = readLock()
    writeLock(rest)
    // The daemon's worker names it a second time.
    rmSync(join(daemonHome, 'worker-owner-endpoint.json'))
  }
  const claude = page.getByRole('menuitemradio', { name: 'Claude', exact: true })
  const openPicker = async () => {
    await page.locator('[data-model-picker]').click()
    await claude.waitFor()
  }
  const canChoose = async () => {
    await openPicker()
    await expect.poll(() => claude.isEnabled(), { timeout: DAEMON_MS }).toBe(true)
  }
  return { ...window, claude, readLock, writeLock, forgetChannel, openPicker, canChoose }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    // No such process.
    return false
  }
}

it('offers Claude after the Host was restarted, killed, and killed with a daemon nobody can reach', { timeout: 5 * DAEMON_MS }, async () => {
  const { restart, restartAfterCrash, readLock, forgetChannel, canChoose } = await openWindow()
  await canChoose()
  const { pid } = readLock()
  await restart()
  await canChoose()
  await restartAfterCrash()
  await canChoose()
  // Both times the daemon was still there, and was taken over.
  expect(readLock().pid).toBe(pid)
  await restartAfterCrash(forgetChannel)
  await canChoose()
  expect(readLock().pid).not.toBe(pid)
  expect(isRunning(pid)).toBe(false)
})

it('leads to the settings while Claude cannot be reached, and reaches it with the next look once that is mended', { timeout: 5 * DAEMON_MS }, async () => {
  const { page, restart, readLock, writeLock, canChoose } = await openWindow()
  await canChoose()
  const lock = readLock()
  await restart(() => { writeLock({ ...lock, startedAt: '2026-01-01T00:00:00.000Z' }) })
  await page.getByRole('button', { name: /^Claude/u }).filter({ hasText: 'Check' }).click({ timeout: DAEMON_MS })
  const settings = page.locator('[data-shortcut-modal=settings]')
  const lookAgain = settings.getByRole('button', { name: 'Try again' })
  await settings.getByText('Does not start').first().waitFor()
  await lookAgain.click()
  await settings.getByText('Does not start').first().waitFor()
  expect(isRunning(lock.pid)).toBe(true)
  writeLock(lock)
  await lookAgain.click()
  await settings.getByText('Does not start').first().waitFor({ state: 'hidden', timeout: DAEMON_MS })
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
  await canChoose()
})

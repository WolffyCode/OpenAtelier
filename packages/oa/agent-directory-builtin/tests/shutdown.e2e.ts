/** Real shell IPC and Desktop Host teardown, with no window or installer. */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi, type TestContext } from 'vitest'
import { DesktopHostUncleanExitError } from '../../../../apps/desktop/src/host-process.ts'
import { desktop } from '../../../../openatelier/tests/0311/desktop.ts'

const budgetMs = 8_000
const quitMs = 2_000
const controlMs = 10_000
const scenarioTimeoutMs = 60_000

async function launch(test: TestContext, behavior: string) {
  const script = readFileSync(join(import.meta.dirname, 'shutdown-probe.mjs'), 'utf8')
    .replace('fixture-behavior', behavior)
  const { host, root } = await desktop(test, script, [{
    attach: () => (message) => {
      if (typeof message === 'object' && message && 'type' in message && message.type === 'shutdown-complete') {
        appendFileSync(join(root, 'events'), 'acknowledged\n')
      }
      return false
    },
  }])
  const { url, authenticationCookie } = await host.start()
  const headers = { cookie: authenticationCookie }
  const initial = await fetch(url, { headers, redirect: 'manual' })
  await initial.body?.cancel()
  const request = await fetch(new URL('/install-activity', url), { headers, redirect: 'manual' })
  expect(await request.text()).toBe('ready')
  const timer = vi.spyOn(globalThis, 'setTimeout')
  test.onTestFinished(() => { timer.mockRestore() })
  const trace = () => readFileSync(join(root, 'events'), 'utf8').trim().split('\n')
  /** Leave a file the probe's owner acts on, and wait until it traced the action. */
  const tell = async (name: string, event: string) => {
    writeFileSync(join(root, name), '')
    await vi.waitFor(() => { expect(trace()).toContain(event) })
  }
  return { host, deadlines: () => timer.mock.calls.map(call => call[1]), trace, tell }
}

it.for([
  ['update', 'pending', false],
  ['update', 'timeout', false],
  ['update', 'clean', true],
  ['quit', 'pending', true],
  ['unlock', 'pending', true],
  ['update', 'absent', true],
] as const)('checks %s with %s activity through DesktopHostProcess', { timeout: scenarioTimeoutMs }, async ([action, behavior, accepts], test) => {
  const { host, trace, deadlines } = await launch(test, behavior)
  expect((await host.inspectQuit()).activeTasks).toBe(false)
  expect(deadlines()).toContain(quitMs)
  if (action !== 'quit') {
    expect(await host.updateTasks('lock')).toBe(false)
    expect(deadlines()).toContain(controlMs)
  }
  if (action === 'unlock') await host.updateTasks('unlock')
  const stopping = host.stop(action === 'update')
  if (accepts) await stopping
  else await expect(stopping).rejects.toBeInstanceOf(DesktopHostUncleanExitError)
  const events = trace()
  const expected: string[] = []
  if (action === 'unlock') expected.push('freeze', 'thaw')
  if (behavior !== 'absent') {
    expected.push('freeze', action === 'update' ? 'stop-update' : 'stop-quit')
    const budget = Number(events.find(item => item.startsWith('budget-'))?.slice('budget-'.length))
    expect(budget).toBeGreaterThan(budgetMs - 1_000)
    expect(budget).toBeLessThanOrEqual(budgetMs)
    expected.push('budget-' + String(budget))
    if (behavior === 'timeout') expected.push('expired')
    if (behavior === 'clean') expected.push('stopped')
  }
  expected.push('disposed')
  if (accepts) expected.push('acknowledged')
  expect(events).toEqual(expected)
})

it('abandons silent checks inside the Host before the shell deadline and recovers on unlock', { timeout: scenarioTimeoutMs }, async (test) => {
  const { host, trace } = await launch(test, 'silent')
  await expect(host.inspectQuit()).rejects.toThrow('task inspection timed out')
  await expect(host.updateTasks('lock')).rejects.toThrow('task inspection timed out')
  await host.updateTasks('unlock')
  expect(trace()).toEqual(['inspection-aborted', 'freeze', 'inspection-aborted', 'thaw'])
  await host.stop()
})

it('refuses updates while a revoked source that failed to thaw awaits its owner, and locks again once the owner confirms',
  { timeout: scenarioTimeoutMs }, async (test) => {
    const { host, trace, tell } = await launch(test, 'revoked')
    expect(await host.updateTasks('lock')).toBe(false)
    await tell('revoke', 'revoked')
    await expect(host.updateTasks('unlock')).rejects.toThrow('did not thaw')
    await expect(host.updateTasks('lock')).rejects.toThrow('admission already locked')
    await tell('confirm', 'confirmed')
    expect(await host.updateTasks('lock')).toBe(false)
    expect(await host.updateTasks('unlock')).toBe(false)
    await host.stop()
    expect(trace()).toEqual(['freeze', 'revoked', 'thaw-failed', 'confirmed', 'disposed', 'acknowledged'])
  })

// The lock stays held until the owner confirms, so the Host stops for an update and withholds the acknowledgement an
// install needs: a quit still completes, an update install is refused.
it.for([
  ['quits', false],
  ['refuses an update install', true],
] as const)('%s while a revoked source that failed to thaw still awaits its owner', { timeout: scenarioTimeoutMs },
  async ([, isUpdate], test) => {
    const { host, trace, tell } = await launch(test, 'revoked')
    expect(await host.updateTasks('lock')).toBe(false)
    await tell('revoke', 'revoked')
    await expect(host.updateTasks('unlock')).rejects.toThrow('did not thaw')
    const stopping = host.stop(isUpdate)
    if (isUpdate) await expect(stopping).rejects.toBeInstanceOf(DesktopHostUncleanExitError)
    else await stopping
    expect(trace()).toEqual(['freeze', 'revoked', 'thaw-failed', 'disposed'])
  })

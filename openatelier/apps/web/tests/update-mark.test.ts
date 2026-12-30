import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import test from 'node:test'
import { browserPages } from '@openatelier/frontend-browser-test'
import type { official } from '../src/official/frontend.ts'
import { startWeb } from '../src/server.ts'
import { deployment, discard, isolatedLogin } from './deployment.ts'

type DesktopUpdateControls = NonNullable<Parameters<typeof official>[0]['updates']>
type DesktopUpdateDetails = Awaited<ReturnType<DesktopUpdateControls['status']>>
const open = browserPages()

test('the gear and About share one subscription even across bar redraws, without checking twice', async t => {
  const root = mkdtempSync('/tmp/oa-update-mark-')
  const { file, executablePath } = deployment(root, 'claude')
  isolatedLogin(root, executablePath)
  const app = await startWeb(file)
  const { page, errors } = await open()
  t.after(async () => {
    await page.close()
    await app.close()
    discard(root)
    assert.deepEqual(errors, [])
  })
  type Probe = typeof window & {
    oaDesktop: { updates: DesktopUpdateControls }
    publish(phase: DesktopUpdateDetails['phase']): void
    checks: number
    readers: number
  }
  await page.addInitScript(() => {
    const probe = window as Probe
    let state: DesktopUpdateDetails = { source: 'feed', phase: 'idle' }
    const readers = new Set<(value: DesktopUpdateDetails) => void>()
    probe.publish = phase => {
      state = { source: 'feed', version: '0.8.1', phase }
      for (const next of readers) next(state)
    }
    probe.checks = probe.readers = 0
    const unused = async () => { throw new Error('Unexpected update action') }
    probe.oaDesktop = { updates: {
      subscribe(next) { probe.readers++; readers.add(next); return () => { readers.delete(next) } },
      async status() { return state },
      async check() { probe.checks++; return state },
      download: unused, install: unused, cancelDownload: unused, revealApplication: unused,
    } }
  })
  await page.goto(app.issueLaunchUrl())
  const gear = page.getByRole('button', { name: '设置', exact: true }).first()
  const marked = page.getByRole('button', { name: '设置, 有新版本', exact: true })
  const dot = marked.locator('.oa-gearMark')
  const row = page.getByRole('treeitem', { name: '关于', exact: true })
  const publish = (phase: DesktopUpdateDetails['phase']) => page.evaluate(value => (window as Probe).publish(value), phase)
  await gear.waitFor()
  assert.equal(await page.locator('.oa-gearMark').count(), 0)
  await publish('available')
  await dot.waitFor()
  await page.setViewportSize({ width: 1120, height: 720 })
  await marked.click()
  const mark = row.getByRole('img', { name: '有新版本' })
  await mark.waitFor()
  await row.click()
  await page.getByRole('button', { name: '下载', exact: true }).waitFor()
  await publish('downloading')
  await mark.waitFor({ state: 'detached' })
  await gear.waitFor()
  assert.equal(await page.locator('.oa-gearMark').count(), 0)
  await publish('ready')
  await mark.waitFor()
  await dot.waitFor()
  assert.deepEqual(await dot.evaluate(node => {
    const style = getComputedStyle(node)
    return [style.width, style.height, style.top, style.right]
  }), ['7px', '7px', '3px', '3px'])
  assert.deepEqual(await page.evaluate(() => [(window as Probe).readers, (window as Probe).checks]), [1, 0])
})

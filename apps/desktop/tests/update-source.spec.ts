/** Whether a build can update itself, by its feed and the folder it runs in. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({ isPackaged: true, isInApplicationsFolder: vi.fn(() => true), getPath: vi.fn(() => '/Volumes/OA/OpenAtelier.app/Contents/MacOS/OpenAtelier') }))
vi.mock('electron', () => ({ app }))
const { applicationBundlePath, desktopUpdateSource } = await import('../src/update-source.ts')

let resources = ''
beforeEach(() => {
  resources = mkdtempSync(join(tmpdir(), 'oa-update-source-'))
  vi.stubGlobal('process', { ...process, platform: 'darwin', resourcesPath: resources })
  app.isPackaged = true
})
afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(resources, { recursive: true })
})

it('takes updates only from a packaged feed, and on macOS only from the Applications folder', () => {
  expect(desktopUpdateSource()).toBe('none')
  writeFileSync(join(resources, 'app-update.yml'), 'provider: generic\n')
  expect(desktopUpdateSource()).toBe('feed')
  app.isInApplicationsFolder.mockReturnValueOnce(false)
  expect(desktopUpdateSource()).toBe('misplaced')
  app.isPackaged = false
  expect(desktopUpdateSource()).toBe('none')
  expect(applicationBundlePath()).toBe('/Volumes/OA/OpenAtelier.app')
})

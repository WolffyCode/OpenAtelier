/** Exercise packaged startup without starting Electron. */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({ isPackaged: true, getAppPath: vi.fn<() => string>(), getVersion: () => '1.0.0',
  setName: vi.fn(), setPath: vi.fn(), setAppLogsPath: vi.fn() }))
vi.mock('electron', () => ({ app }))
const original = { ...process.env }
afterEach(() => {
  app.isPackaged = true
  process.env = { ...original }
  vi.resetModules()
  vi.clearAllMocks()
})

it('selects the manifest channel and overrides inherited Host settings before startup', async () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-channel-'))
  app.getAppPath.mockReturnValue(root)
  writeFileSync(join(root, 'package.json'), JSON.stringify({ oaChannel: 'alpha' }))
  Object.assign(process.env, { OA_DATA_ROOT: root, OA_CHANNEL: 'beta', DSH_HOME: '/unused', DSH_TELEMETRY_DISABLED: '' })
  const { applicationVersion } = await import('../src/oa-identity.ts')
  expect(applicationVersion).toBe(app.getVersion())
  expect(app.setName).toHaveBeenCalledWith('OpenAtelier Alpha')
  expect(app.setPath).toHaveBeenCalledWith('userData', join(root, 'electron'))
  expect(app.setAppLogsPath).toHaveBeenCalledWith(join(root, 'logs'))
  expect(process.env).toMatchObject({ OA_CHANNEL: 'alpha', DSH_HOME: join(root, 'dsh'), DSH_TELEMETRY_DISABLED: '1',
    DSH_DESKTOP_ACCOUNT_SIGN_IN: 'off', DSH_USER_AGENT_VERSION: '1.0.0', OA_DOCUMENTS_FOLDER: 'OpenAtelier Alpha' })
  expect(process.env.OA_DOCUMENTS_DIRECTORY).toBeUndefined()
})

it('uses the product version in development with the DSH package still on disk', async () => {
  app.isPackaged = false
  app.getAppPath.mockReturnValue(mkdtempSync(join(tmpdir(), 'desktop-source-')))
  const { applicationVersion, identity } = await import('../src/oa-identity.ts')
  expect(applicationVersion).toBe(identity.productVersion)
  expect(process.env.DSH_USER_AGENT_VERSION).toBe(identity.productVersion)
})

it('rejects a mismatched root before setting Electron paths', async () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-channel-'))
  app.getAppPath.mockReturnValue(root)
  writeFileSync(join(root, 'package.json'), JSON.stringify({ oaChannel: 'alpha' }))
  writeFileSync(join(root, 'oa-root.json'), JSON.stringify({ channel: 'beta', formatVersion: 1 }))
  process.env.OA_DATA_ROOT = root
  await expect(import('../src/oa-identity.ts')).rejects.toThrow('Incompatible')
  expect(app.setPath).not.toHaveBeenCalled()
})

// Adapted from OpenAtelier 7875abbc, apps/desktop/tests/update-provider.spec.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import { expect, it, vi } from 'vitest'
import type { AppUpdater } from 'electron-updater'
import type { RequestOptions } from 'node:http'
import { installDesktopUpdateProvider } from '../src/updates/electron-updater/provider.ts'

it('reads stable-mac.yml without asking for a device identifier or sending one', async () => {
  const url = 'https://raw.githubusercontent.com/WolffyCode/OpenAtelier/refs/heads/oa-v3-beta-feed/'
  const request = vi.fn(async (_options: RequestOptions) => 'version: 0.2.0\nfiles:\n  - url: https://github.com/WolffyCode/OpenAtelier/releases/download/oa-v3-beta-0.2.0/OpenAtelier-v3-beta-0.2.0-mac-arm64.zip\n    sha512: ZmFrZQ==\n    size: 4\n')
  const updater = {
    app: { whenReady: async () => {} }, channel: 'stable', isAddNoCacheQuery: true,
    configOnDisk: { value: Promise.resolve({ provider: 'generic', url }) },
    createProviderRuntimeOptions: () => ({ platform: 'darwin', executor: { request } }),
    getUpdateInfoAndProvider: async () => ({ info: { version: 'unexpected' } }),
    get stagingUserIdPromise(): never { throw new Error('device id requested') },
  }
  installDesktopUpdateProvider(updater as object as AppUpdater)
  expect((await updater.getUpdateInfoAndProvider()).info.version).toBe('0.2.0')
  const options = request.mock.calls[0]?.[0]
  expect(options?.path).toMatch(/oa-v3-beta-feed\/stable-mac\.yml\?/u)
  expect(JSON.stringify(options?.headers ?? {})).not.toMatch(/staging|device|client-version/iu)
})

it('resolves absolute GitHub ZIP links and refuses a different tag for the requested version', async () => {
  const url = 'https://raw.githubusercontent.com/WolffyCode/OpenAtelier/refs/heads/oa-v3-beta-feed/'
  const archive = 'https://github.com/WolffyCode/OpenAtelier/releases/download/oa-v3-beta-0.1.1/OpenAtelier-v3-beta-0.1.1-mac-arm64.zip'
  let version = '0.1.1'
  const request = async () => 'version: ' + version + '\nfiles:\n  - url: ' + archive + '\n    sha512: ZmFrZQ==\n    size: 4\n'
  const updater = {
    app: { whenReady: async () => {} }, channel: 'stable', isAddNoCacheQuery: true,
    configOnDisk: { value: Promise.resolve({ provider: 'generic', url }) },
    createProviderRuntimeOptions: () => ({ platform: 'darwin', executor: { request } }),
    getUpdateInfoAndProvider: async (): Promise<{ info: object; provider: { resolveFiles(info: object): { url: URL }[] } }> => { throw new Error('not installed') },
  }
  installDesktopUpdateProvider(updater as object as AppUpdater)
  const { info, provider } = await updater.getUpdateInfoAndProvider()
  expect(provider.resolveFiles(info)[0]?.url.href).toBe(archive)
  version = '0.1.2'
  await expect(updater.getUpdateInfoAndProvider()).rejects.toThrow('outside this release')
})

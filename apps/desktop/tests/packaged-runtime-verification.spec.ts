import { describe, expect, it, vi } from 'vitest'
import { desktopIdentity } from '@openatelier/identity'
import { desktopBuildVersionPrefix } from '../scripts/desktop-build-version.mjs'
import { localClientBranding } from '../scripts/local-client-branding.ts'

const { verifyDesktopRuntime } = vi.hoisted(() => ({
  verifyDesktopRuntime: vi.fn<(root: string, expected: string) => Promise<void>>(async () => undefined),
}))
// The hook imports the built tree, which a clean checkout has not produced; this is the path it resolves.
vi.mock('/apps/desktop/lib/types/runtime-tree.js', () => ({ verifyDesktopRuntime }))
vi.mock('../scripts/daemon-compiler.mjs', () => ({ placeDaemonCompiler: async () => '' }))
vi.mock('../scripts/windows-asar-unpack.mjs', async importOriginal => ({
  ...await importOriginal<typeof import('../scripts/windows-asar-unpack.mjs')>(),
  verifyWindowsAsarUnpack: async () => undefined,
}))

const ENVIRONMENT = {
  DSH_DESKTOP_APP_ID: 'com.example.installer',
  DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.com',
  DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.com'] }),
  DSH_DESKTOP_TARGET_PLATFORM: 'win32',
  DSH_DESKTOP_TARGET_ARCH: 'x64',
  DSH_DESKTOP_UNSIGNED: '1',
  DOWNLOAD_TEST_ORIGIN: 'https://desktop-updates.example.com',
  DOWNLOAD_TEST_RELEASE_ID: '0123456789abcdef0123456789abcdef',
}

const CONTEXT = { appOutDir: 'out', packager: { getResourcesDir: () => 'out/resources' } }

/**
 * Run the packaging hook that verifies the bundled runtime.
 * @returns The version that hook required the runtime to declare.
 */
async function requiredRuntimeVersion(): Promise<unknown> {
  verifyDesktopRuntime.mockClear()
  const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
  const config = createElectronBuilderConfig(ENVIRONMENT, 'win32', 'x64')
  expect(config.extraMetadata).toMatchObject({ version: desktopIdentity().productVersion })
  expect(localClientBranding(ENVIRONMENT).DSH_CLIENT_PRODUCT_VERSION).toBe(desktopIdentity().productVersion)
  await config.afterPack(CONTEXT as never)
  return verifyDesktopRuntime.mock.calls[0]?.[1]
}

describe('packaged runtime verification', () => {
  it('ships the desktop product version but verifies the DSH runtime against its own manifest', async () => {
    const dshVersion = (JSON.parse(
      await import('node:fs/promises').then(async fs => fs.readFile(new URL('../package.json', import.meta.url), 'utf8')),
    ) as { version: string }).version
    expect(await requiredRuntimeVersion()).toBe(dshVersion)
  })

  it('does not let a build version change what the bundled runtime must declare', async () => {
    const dshVersion = (JSON.parse(
      await import('node:fs/promises').then(async fs => fs.readFile(new URL('../package.json', import.meta.url), 'utf8')),
    ) as { version: string }).version
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    verifyDesktopRuntime.mockClear()
    const version = `${desktopBuildVersionPrefix(desktopIdentity().productVersion)}20260921.1`
    const env = { ...ENVIRONMENT, DSH_DESKTOP_BUILD_VERSION: version }
    const config = createElectronBuilderConfig(env, 'win32', 'x64')
    expect(config.extraMetadata).toMatchObject({ version })
    expect(localClientBranding(env).DSH_CLIENT_PRODUCT_VERSION).toBe(version)
    await config.afterPack(CONTEXT as never)
    expect(verifyDesktopRuntime.mock.calls[0]?.[1]).toBe(dshVersion)
  })
})

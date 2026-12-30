// Adapted from OpenAtelier 7875abbc, apps/desktop/src/updates/electron-updater/provider.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import { archiveAllowed } from './address.mjs'
import type { AppUpdater } from 'electron-updater'
import { GenericProvider } from 'electron-updater/out/providers/GenericProvider.js'
import type { ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider.js'

type Configuration = ConstructorParameters<typeof GenericProvider>[0]

/** electron-updater 6.8.9 normally generates a persistent device ID in getUpdateInfoAndProvider.
 * The public release takes no per-installation headers and does no gradual rollout. */
export function installDesktopUpdateProvider(updater: AppUpdater, route?: (url: string) => Promise<void>) {
  const owner = updater as object as {
    app: { whenReady(): Promise<void> }
    configOnDisk: { value: Promise<Configuration> }
    createProviderRuntimeOptions(): ProviderRuntimeOptions
    getUpdateInfoAndProvider(): Promise<unknown>
  }
  owner.getUpdateInfoAndProvider = async () => {
    await owner.app.whenReady()
    const configuration = await owner.configOnDisk.value
    if (configuration?.provider !== 'generic' || !configuration.url) throw new Error('Missing application feed')
    if (route) await route(configuration.url)
    const provider = new GenericProvider(configuration, updater, owner.createProviderRuntimeOptions())
    const info = await provider.getLatestVersion()
    if (info.stagingPercentage !== undefined) throw new Error('Unexpected staged release')
    if (info.files.length !== 1 || 'packages' in info) throw new Error('Expected a single Mac archive')
    for (const file of info.files) {
      const resolved = new URL(file.url, configuration.url)
      if (!archiveAllowed(configuration.url, resolved.href, info.version)) throw new Error('Package outside this release')
      file.url = resolved.href
    }
    return { info, provider }
  }
}

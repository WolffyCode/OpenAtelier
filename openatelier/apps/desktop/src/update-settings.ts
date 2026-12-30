// Adapted from OpenAtelier 7875abbc, apps/desktop/src/update-settings.ts and updates/electron-updater/channel.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import type { AppUpdater } from 'electron-updater'

/** The package selects one GitHub prerelease directory. The YAML channel inside it is always stable. */
export function configureUpdates(updater: AppUpdater) {
  updater.channel = 'stable'
  updater.allowDowngrade = false
  updater.allowPrerelease = false
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  updater.disableDifferentialDownload = true
  updater.logger = null
}

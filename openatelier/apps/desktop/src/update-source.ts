// Adapted from OpenAtelier 7875abbc, apps/desktop/src/update-source.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
/** Whether this application can update itself: its packaged feed, and the folder it runs in. */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { DesktopUpdateSourceKind } from './ipc.ts'

/** The feed address the packager writes; a build that takes no updates has none. */
const FEED_FILE = 'app-update.yml'

/**
 * Whether this build was packaged with a feed.
 * @returns false in development and for unsigned builds.
 */
export function hasPackagedFeed(): boolean {
  return app.isPackaged && existsSync(join(process.resourcesPath, FEED_FILE))
}

/**
 * Where this application's updates come from.
 * @returns `misplaced` on macOS outside the Applications folder, where the updater cannot replace the application.
 */
export function desktopUpdateSource(): DesktopUpdateSourceKind {
  if (!hasPackagedFeed()) return 'none'
  const isMisplaced = process.platform === 'darwin' && !app.isInApplicationsFolder()
  return isMisplaced ? 'misplaced' : 'feed'
}

/**
 * The application as the file manager shows it.
 * @returns the bundle on macOS, the executable elsewhere.
 */
export function applicationBundlePath(): string {
  const executable = app.getPath('exe')
  // <name>.app/Contents/MacOS/<executable>
  return process.platform === 'darwin' ? dirname(dirname(dirname(executable))) : executable
}

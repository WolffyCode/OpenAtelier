/** Select the packaged channel before any module reads Electron or Host paths. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { configureDesktopEnvironment, desktopIdentity, desktopPaths, initializeDesktopRoot } from '@openatelier/identity'

function channel(): string {
  if (!app.isPackaged) return 'dev'
  const manifest = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as { oaChannel?: unknown }
  assert.ok(typeof manifest.oaChannel === 'string' && manifest.oaChannel !== 'dev', 'Missing or invalid desktop package channel')
  return manifest.oaChannel
}

/** Application identity selected by the installed manifest or the development checkout. */
export const identity = desktopIdentity(channel(), app.getAppPath())
const paths = desktopPaths(identity, homedir(), process.env.OA_DATA_ROOT)
export const applicationVersion = app.isPackaged ? app.getVersion() : identity.productVersion
initializeDesktopRoot(identity, paths, applicationVersion)
configureDesktopEnvironment(process.env, identity, paths, applicationVersion)
app.setName(identity.appName)
app.setPath('userData', paths.userData)
app.setAppLogsPath(paths.logs)

// Adapted from OpenAtelier 7875abbc, apps/desktop/scripts/{packaged-update-feed,macos-app-update-config,electron-builder-config}.mjs.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { feed } from '../src/updates/electron-updater/address.mjs'

/** A local test identity may only use a loopback feed. It never contacts the release channel. */
export function packagedUpdateFeed(testing, testUrl) {
  if (!testing) {
    if (testUrl) throw new Error('A release must use its published feed')
    return feed
  }
  if (!testUrl) return
  const url = new URL(testUrl)
  if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:' || url.username || url.password ||
      url.search || url.hash || !url.pathname.endsWith('/')) throw new Error('Expected a loopback test feed directory')
  return url.href
}

export function macUpdateConfig(url, identifier) {
  return `provider: generic
url: ${url}
channel: stable
updaterCacheDirName: ${identifier}-updater
`
}

/** Write and reread the generic provider configuration before signing the application. */
export function writeMacOSAppUpdateConfig(resources, url, identifier) {
  const file = join(resources, 'app-update.yml')
  const text = macUpdateConfig(url, identifier)
  writeFileSync(file, text, { flag: 'wx' })
  if (readFileSync(file, 'utf8') !== text) throw new Error('Packaged update source differs from the selected feed')
}

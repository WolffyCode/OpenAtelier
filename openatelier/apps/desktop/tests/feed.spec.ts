// Adapted from OpenAtelier 7875abbc, apps/desktop/tests/macos-app-update-config.spec.ts.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import { expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { packagedUpdateFeed, writeMacOSAppUpdateConfig } from '../scripts/packaged-update-feed.mjs'

it('packs the beta channel into a stable Mac feed and rejects release overrides', () => {
  const folder = mkdtempSync(join(tmpdir(), 'oa-feed-'))
  try {
    const url = packagedUpdateFeed(false)
    expect(url).toBe('https://raw.githubusercontent.com/WolffyCode/OpenAtelier/refs/heads/oa-v3-beta-feed/')
    writeMacOSAppUpdateConfig(folder, url, 'sample')
    expect(readFileSync(join(folder, 'app-update.yml'), 'utf8')).toBe(
      `provider: generic\nurl: ${url}\nchannel: stable\nupdaterCacheDirName: sample-updater\n`)
    expect(() => packagedUpdateFeed(false, 'http://127.0.0.1:9876/')).toThrow()
    expect(() => packagedUpdateFeed(true, url)).toThrow()
    expect(packagedUpdateFeed(true)).toBeUndefined()
    expect(packagedUpdateFeed(true, 'http://127.0.0.1:9876/')).toBe('http://127.0.0.1:9876/')
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

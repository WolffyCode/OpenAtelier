import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { configureDesktopEnvironment, desktopIdentity, desktopPaths, desktopUpdateFeedUrl, initializeDesktopRoot } from '../index.mjs'

test('all channels share a product release independent of the package manager', () => {
  const { productVersion } = desktopIdentity()
  assert.match(productVersion, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u)
  for (const channel of ['dev', 'alpha', 'beta', 'release']) {
    assert.equal(desktopIdentity(channel, tmpdir()).productVersion, productVersion)
  }
})

test('each channel and platform reads the release of this line that carries it, never the latest one', () => {
  const targets = ['mac-arm64', 'mac-x64', 'win-x64']
  const feeds = ['alpha', 'beta', 'release'].flatMap(channel => targets.map(target => desktopUpdateFeedUrl(channel, target)))
  assert.equal(new Set(feeds).size, feeds.length)
  assert.equal(desktopUpdateFeedUrl(undefined, 'mac-arm64'), 'https://github.com/WolffyCode/OpenAtelier/releases/download/openatelier-2.0-alpha-mac-arm64/')
  for (const feed of feeds) {
    const tag = new URL(feed).pathname.split('/').at(-2)
    // The tags of OpenAtelier 1: v1.0.0-beta, index-8, plugin-….
    assert.match(tag, /^openatelier-2\.0-/u)
    assert.doesNotMatch(feed, /latest/u)
  }
  assert.throws(() => desktopUpdateFeedUrl('preview', 'mac-arm64'))
})

test('packaged channels isolate data and override inherited Host settings', () => {
  const home = mkdtempSync(join(tmpdir(), 'oa-channels-'))
  assert.equal(desktopIdentity().channel, 'alpha')
  assert.throws(() => desktopIdentity('preview'))
  for (const channel of ['alpha', 'beta', 'release']) {
    const identity = desktopIdentity(channel)
    const suffix = channel === 'release' ? '' : `.${channel}`
    assert.equal(identity.appId, `com.wolffycode.openatelier${suffix}`)
    assert.equal(identity.protocol, 'openatelier' + suffix.replace('.', '-'))
    const paths = desktopPaths(identity, home)
    assert.equal(paths.root, join(home, '.oa', channel))
    assert.throws(() => desktopPaths(identity, home, 'relative'))
    initializeDesktopRoot(identity, paths, '1')
    initializeDesktopRoot(identity, paths, '2')
    assert.equal(JSON.parse(readFileSync(join(paths.root, 'oa-root.json'))).createdBy, '1')
    const environment = {
      DSH_HOME: home, DSH_TELEMETRY_DISABLED: '', DSH_DESKTOP_ACCOUNT_SIGN_IN: 'on',
      DSH_DESKTOP_STARTUP_WELCOME: 'on', OA_DOCUMENTS_DIRECTORY: home,
    }
    configureDesktopEnvironment(environment, identity, paths, '2')
    assert.equal(environment.DSH_HOME, join(paths.root, 'dsh'))
    assert.equal(environment.DSH_TELEMETRY_DISABLED, '1')
    assert.equal(environment.DSH_DESKTOP_ACCOUNT_SIGN_IN, 'off')
    assert.equal(environment.DSH_DESKTOP_STARTUP_WELCOME, 'off')
    assert.equal(environment.DSH_USER_AGENT_VERSION, '2')
    assert.equal(environment.OA_DOCUMENTS_DIRECTORY, undefined)
  }
})

test('a mismatched channel or format leaves the root untouched', () => {
  for (const marker of [{ channel: 'beta', formatVersion: 1 }, { channel: 'alpha', formatVersion: 2 }]) {
    const root = mkdtempSync(join(tmpdir(), 'oa-invalid-'))
    writeFileSync(join(root, 'oa-root.json'), JSON.stringify(marker))
    assert.throws(() => initializeDesktopRoot(desktopIdentity(), desktopPaths(desktopIdentity(), root, root), '1'))
    assert.deepEqual(readdirSync(root), ['oa-root.json'])
  }
})

test('two development checkouts have distinct locations, bundle IDs and port ranges', () => {
  const [first, second] = ['one', 'two'].map(name => desktopIdentity('dev', join(tmpdir(), name, 'apps', 'desktop')))
  assert.notEqual(first.appId, second.appId)
  assert.notEqual(first.portBase, second.portBase)
  for (const key of ['root', 'home', 'userData', 'logs', 'documents']) {
    assert.notEqual(desktopPaths(first, tmpdir(), tmpdir())[key], desktopPaths(second, tmpdir(), tmpdir())[key])
  }
})

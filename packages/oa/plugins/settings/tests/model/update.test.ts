import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError, PluginFeed, updateApis, type UpdateState } from '@openatelier/contracts-backend'
import { SoftwareUpdate } from '../../src/client/model/update.ts'
import { versionText } from '../../src/client/model/version.ts'

const state = (version: string | null, build: string | null = null, source: UpdateState['current']['source'] = 'package'): UpdateState => ({
  hostId: 'host', channel: 'alpha', current: { source, version, build }, revision: 0, phase: 'unsupported', reason: 'noFeed', canUpdate: false,
})
const settle = () => new Promise(resolve => setImmediate(resolve))

test('the version is named with its channel, a checkout says so, and an unreadable one is not invented', () => {
  assert.equal(versionText(state('0.6.0', '20261230')), '0.6.0 · Alpha')
  assert.equal(versionText({ ...state('0.1.0', '20261230'), channel: 'beta' }), '0.1.0 · Beta')
  assert.equal(versionText(state('0.1.0', null, 'source')), '0.1.0 · 源码版')
  assert.equal(versionText(state(null)), '读不到版本号')
  assert.equal(versionText(state(null, null, 'source')), '读不到版本号')
})

test('the host is asked once while anything shows the version, and again after the connection came back', async () => {
  const feeds: PluginFeed<never>[] = []
  let isOnline = false
  let releases = 0
  const update = new SoftwareUpdate({ subscribe(id) {
    assert.equal(id, updateApis.state.id)
    if (!isOnline) throw new BackendError('oa:error.offline')
    const feed = new PluginFeed<never>(() => { releases++ }, 'feed')
    feeds.push(feed)
    return feed
  } })
  update.resume()
  assert.equal(feeds.length, 0)

  let changes = 0
  const first = update.subscribe(() => { changes++ })
  await settle()
  assert.deepEqual([update.getSnapshot(), update.isUnavailable, changes], [undefined, true, 1])

  isOnline = true
  update.resume()
  const second = update.subscribe(() => {})
  assert.equal(feeds.length, 1)
  feeds[0]!.push(state('0.7.0') as never)
  await settle()
  assert.equal(update.getSnapshot()?.current.version, '0.7.0')
  assert.equal(update.isUnavailable, false)

  feeds[0]!.end(new BackendError('oa:error.offline'))
  await settle()
  assert.equal(update.getSnapshot()?.current.version, '0.7.0')
  assert.equal(update.isUnavailable, false)
  update.resume()
  assert.equal(feeds.length, 2)
  feeds[1]!.push(state('0.8.0') as never)
  await settle()
  assert.equal(update.getSnapshot()?.current.version, '0.8.0')

  const before = releases
  first()
  assert.equal(releases, before)
  second()
  await settle()
  assert.equal(releases, before + 1)
  update.resume()
  assert.equal(feeds.length, 2)
})

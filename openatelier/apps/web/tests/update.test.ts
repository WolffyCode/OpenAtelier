import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { updateApis } from '@openatelier/contracts-backend'
import { startWeb } from '../src/server.ts'
import { browser } from './browser.ts'
import { deployment, discard, isolatedLogin } from './deployment.ts'

test('two authenticated pages see the same running host and source version without a guard or updater', async t => {
  const root = mkdtempSync('/tmp/oa-update-')
  const { file, dataRoot, executablePath } = deployment(root, 'claude')
  isolatedLogin(root, executablePath)
  const connect = browser(t)
  const app = await startWeb(file)
  t.after(async () => {
    try { await app.close() } finally { discard(root) }
  })
  const { hostId } = JSON.parse(readFileSync(dataRoot + '/oa-root.json', 'utf8'))
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const { id, permission } = updateApis.state
  assert.equal(id, 'oa:update.state')
  assert.equal(permission, 'oa:app.manage')
  const left = await connect(app.issueLaunchUrl())
  const right = await connect(app.issueLaunchUrl())
  for (const page of [left, right]) {
    const stream = page.plugins.subscribe(id, {})
    try {
      assert.deepEqual(await stream[Symbol.asyncIterator]().next(), { done: false, value: {
        hostId, channel: 'alpha', current: { source: 'source', version, build: null },
        revision: 0, phase: 'unsupported', reason: 'noFeed', canUpdate: false,
      } })
    } finally { await stream.release() }
  }
  const denied = left.plugins.subscribe(id, {}, 'oa:chat')
  try {
    await assert.rejects(denied[Symbol.asyncIterator]().next(), { code: 'oa:error.forbidden' })
  } finally {
    await denied.release()
    left.close()
    right.close()
  }
})

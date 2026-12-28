/** Exercise the public client and navigation without issuing a real ticket. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { restore } from '../src/navigation.ts'
import { beginSession } from '../src/launch.ts'

test('a rejected ticket is removed before the request and the clean page never retries it', async t => {
  const origin = 'http://127.0.0.1:42321'
  const synthetic = 'x'.repeat(43)
  const replaced = Promise.withResolvers<string>()
  const url = new URL(origin + '/?oa:chat#oa:access=' + synthetic)
  const location = Object.assign(url, { replace: replaced.resolve })
  const history = { replaceState(_state: unknown, _title: string, address: string | URL) {
    location.href = String(address)
  } }
  Object.assign(globalThis, { location, history })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'location')
    Reflect.deleteProperty(globalThis, 'history')
  })
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (address: string, options: RequestInit) => {
    requests++
    assert.ok(!location.hash)
    assert.ok(!address.includes(synthetic))
    assert.ok(new Headers(options.headers).has('Authorization'))
    return new Response(null, { status: 401 })
  })
  assert.equal(beginSession(), undefined)
  const next = await replaced.promise
  assert.ok(!next.includes(synthetic))
  location.href = next
  await assert.rejects(beginSession()!, { code: 'oa:error.unauthorized' })
  assert.equal(location.origin, origin)
  assert.deepEqual(restore(location.search, null), {})
  assert.equal(requests, 1)
})

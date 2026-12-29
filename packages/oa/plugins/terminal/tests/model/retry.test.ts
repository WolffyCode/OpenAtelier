import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'
import { chromium } from 'playwright-core'

test('the page channel delivers terminal errors that wait for the next catalog, not a retry timer', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const origin = 'http://127.0.0.1:18181'
  await page.route(origin + '/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' }))
  await page.route(origin + '/oa:wire/18181', route => route.fulfill({ status: 204 }))
  const failures = ['oa:error.offline', 'oa:error.cancelled', 'oa:error.forbidden', 'oa:error.unavailable']
  await page.routeWebSocket('ws://127.0.0.1:18181/oa:wire/18181', (socket) => {
    socket.onMessage((data) => {
      const frame = JSON.parse(data.toString())
      if (frame.type === 'oa:hello') return socket.send(data)
      if (frame.type !== 'oa:stream.open') return
      const code = failures.shift()
      if (!code) return socket.close()
      socket.send(JSON.stringify({ type: 'oa:stream.end', subscriptionId: frame.subscriptionId,
        error: { code, name: 'Error', message: code } }))
    })
  })
  await page.goto(origin)
  // Use the same public client as the application. The transport reconstructs errors from wire frames.
  const script = buildSync({
    stdin: { resolveDir: '../../../../openatelier/apps/web', contents: `
      import { connectBackend } from '@openatelier/frontend-backend-client'
      import { terminalApis } from '@openatelier/contracts-backend'
      import { canRetry } from '../../../packages/oa/plugins/terminal/src/client/model/retry.ts'
      window.results = connectBackend().then(async session => {
        const results = []
        while (!session.ended.aborted) {
          const stream = session.plugins.subscribe(terminalApis.changes.id, {}, 'oa:terminal')
          try { await stream[Symbol.asyncIterator]().next() }
          catch (error) { results.push([error.code, canRetry(error)]) }
          finally { await stream.release() }
        }
        return results
      })
    ` },
    platform: 'browser', format: 'iife', target: 'es2024', bundle: true, write: false,
  })
  await page.addScriptTag({ content: script.outputFiles[0]!.text })
  assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'results')), [
    ['oa:error.offline', false], ['oa:error.cancelled', false], ['oa:error.forbidden', false],
    ['oa:error.unavailable', true], ['oa:error.disconnected', false],
  ])
})

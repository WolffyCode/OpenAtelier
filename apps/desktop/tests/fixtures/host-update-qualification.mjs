/** Built Host qualification; the profile and all session data belong to the caller's private directory. */
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { installDesktopUpdateTaskControl } from '../../../desktop-host/lib/types/update-tasks.js'
import { ready } from './host-update-control.mjs'

const root = process.argv[2]
assert.ok(root)
const project = join(root, 'project')
const require = createRequire(join(project, 'package.json'))
const observed = []
const { runProfile } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh/profile-boot')).href)
const { loadLayeredEnv, loadProfileDirectory } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')).href)
const installAnchor = require.resolve('@deepseek-ai/dsh/package.json')
const running = await runProfile({ environment: loadLayeredEnv('dsh'), profile: 'desktop',
  resolvedProfile: { profile: loadProfileDirectory('dsh', project, installAnchor), installAnchor },
  patchFiles: [], args: ['--no-open', '--port', '0'] })
const updateControl = installDesktopUpdateTaskControl(running.ctx)
const host = { updateTasks: action => updateControl.request(action), dispose: () => running.shutdown.shutdown(0) }
const entries = []
running.ctx.emit(running.ctx.webServer, 'webserver/entry-url', running.ctx.webServer.getOrigin(), entries)
const applicationUrl = entries.find(entry => entry.open)?.url
assert.ok(applicationUrl)
const exchange = await fetch(applicationUrl, { redirect: 'manual' })
const cookie = exchange.headers.get('set-cookie')?.split(';', 1)[0]
assert.ok(cookie)
const apiUrl = new URL('/api/qualification', applicationUrl)
try {
  const ctx = await ready.promise
  let activity = 'idle'
  const unregister = ctx.workspaceRegistry.activities.register({
    inspect: async () => activity,
    freeze: async () => {},
    thaw() {},
    stop: async () => ({ kind: 'stopped' }),
  })
  try {
    for (const result of ['idle', 'active', 'unknown']) {
      const entered = Promise.withResolvers()
      const finish = Promise.withResolvers()
      const remove = ctx.connection.fetch.register({
        path: '/api/update-qualification', methods: ['POST'], requestBody: 'buffered',
        async fetch() {
          entered.resolve()
          await finish.promise
          activity = result
          return new Response('finished')
        },
      })
      const pending = fetch(new URL('/api/update-qualification', applicationUrl), { method: 'POST', headers: { cookie } })
      try {
        await Promise.race([entered.promise, pending.then(response => assert.fail(`Request refused: ${response.status}`))])
        assert.equal(await host.updateTasks('inspect'), false)
        let drained = false
        const locking = host.updateTasks('lock').finally(() => { drained = true })
        const checked = result === 'idle' ? locking : assert.rejects(locking, new RegExp(result, 'u'))
        assert.equal((await fetch(apiUrl, { headers: { cookie } })).status, 503)
        assert.equal(drained, false)
        finish.resolve()
        const locked = await checked
        if (result === 'idle') assert.equal(locked, false)
        const response = await pending
        assert.equal(await response.text(), 'finished')
        assert.equal(await host.updateTasks('unlock'), result !== 'idle')
        assert.equal((await fetch(apiUrl, { headers: { cookie } })).status, 404)
        observed.push(result)
      } finally {
        finish.resolve()
        await pending
        remove()
        activity = 'idle'
      }
    }
  } finally { unregister() }
} finally { await host.dispose() }
await assert.rejects(host.updateTasks('inspect'), /Host is stopping/)
await assert.rejects(host.updateTasks('lock'), /Host is stopping/)
observed.push('disposed-host-refuses-task-inspection')
await writeFile(join(root, 'result.json'), JSON.stringify({ realHost: true, observed,
  hostDisposed: true, installerExecuted: false }, null, 2) + '\n')

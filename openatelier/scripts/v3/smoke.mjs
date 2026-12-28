/** Load the built ESM exports without falling back to modules in the enclosing checkout. */
import assert from 'node:assert/strict'
import { createRequire, isBuiltin, registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const workspace = new URL('../../../packages/oa/', import.meta.url)
const store = realpathSync(new URL('node_modules/.pnpm', workspace)) + sep

async function loadPackage(dir, name, runtime = false) {
  const pkg = new URL(dir + '/', workspace)
  const load = createRequire(new URL('package.json', pkg))
  const lib = realpathSync(new URL('lib', pkg)) + sep
  assert.equal(lib, fileURLToPath(new URL('lib/', pkg)))
  const zod = runtime ? undefined : realpathSync(new URL('node_modules/zod', pkg)) + sep
  if (zod) assert(zod.startsWith(store))
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context)
      if (runtime && isBuiltin(resolved.url)) return resolved
      const file = realpathSync(fileURLToPath(resolved.url))
      let allowed = file.startsWith(lib)
      if (runtime && file.startsWith(store)) {
        const parent = context.parentURL
        const direct = parent && fileURLToPath(parent).startsWith(lib)
        allowed = !direct || specifier.startsWith('@getpaseo/')
      }
      if (zod && file.startsWith(zod)) allowed = true
      assert(allowed, 'Unexpected runtime dependency: ' + specifier)
      return resolved
    },
  })
  try {
    return await import(load.resolve(name))
  } finally {
    hook.deregister()
  }
}

const api = await loadPackage('contracts/backend', '@openatelier/contracts-backend')
const hello = { type: 'oa:hello', protocol: 'oa:1' }
assert.deepEqual(api.parseClientFrame(hello), hello)
assert.throws(() => api.parseClientFrame({ ...hello, protocol: 'legacy' }), api.BackendError)
const runtime = await loadPackage('paseo-service/runtime', '@openatelier/paseo-service-runtime', true)
const home = realpathSync(mkdtempSync(join(tmpdir(), 'oa-runtime-')))
const workspacePath = join(home, 'project')
mkdirSync(workspacePath)
writeFileSync(join(home, 'fixture'), '1')
const service = runtime.createPaseoRuntime({
  dataRoot: join(home, 'data'),
  workspacePath,
  environment: { HOME: home, PATH: '/usr/bin:/bin' },
  providers: {
    sample: {
      enabled: true, extends: 'acp', label: 'Fixture',
      command: [process.execPath, fileURLToPath(new URL('paseo-service/runtime/tests/provider.mjs', workspace))],
      models: [{ id: 'test', label: 'Test' }],
    },
  },
})
try {
  const { client, workspaceId } = await service.connect()
  assert.equal(client.getLastServerInfoMessage()?.version, '0.22.4')
  assert.equal((await client.fetchWorkspace(workspaceId))?.workspaceDirectory, workspacePath)
  assert.equal((await client.fetchAgents()).entries.length, 0)
} finally {
  await service.close()
  rmSync(home, { recursive: true })
}
assert.equal(service.status, 'closed')
console.log('Checked built OpenAtelier backend protocol and private runtime')

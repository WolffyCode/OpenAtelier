/** Exercise the published ESM entry with runtime resolution restricted to this package and its validator. */
import assert from 'node:assert/strict'
import { createRequire, registerHooks } from 'node:module'
import { realpathSync } from 'node:fs'
import { sep } from 'node:path'
import { fileURLToPath } from 'node:url'

async function smoke() {
  const pkg = new URL('../../../packages/oa/contracts/backend/', import.meta.url)
  const load = createRequire(new URL('package.json', pkg))
  const roots = ['lib', 'node_modules/zod'].map(dir => realpathSync(new URL(dir, pkg)) + sep)
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context)
      const file = realpathSync(fileURLToPath(resolved.url))
      assert(roots.some(dir => file.startsWith(dir)), 'Unexpected runtime dependency: ' + specifier)
      return resolved
    },
  })
  try {
    const api = await import(load.resolve('@openatelier/contracts-backend'))
    const hello = { type: 'oa:hello', protocol: 'oa:1' }
    assert.deepEqual(api.parseClientFrame(hello), hello)
    assert.throws(() => api.parseClientFrame({ ...hello, protocol: 'legacy' }), api.BackendError)
    console.log('Checked built OpenAtelier backend protocol')
  } finally {
    hook.deregister()
  }
}

await smoke()

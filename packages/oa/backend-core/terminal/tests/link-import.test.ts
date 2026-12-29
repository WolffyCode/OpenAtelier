import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

test('loading the backend link does not load the PTY, emulator or host listener', async () => {
  const imports = new Set<string>()
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      imports.add(specifier)
      return next(specifier, context)
    },
  })
  try {
    const { openTerminalLink } = await import('../src/link/index.ts')
    assert.equal(typeof openTerminalLink, 'function')
    assert.ok(!imports.has('node-pty'))
    assert.ok(!imports.has('@xterm/headless'))
    assert.ok(![...imports].some(path => path.endsWith('/listener.ts')))
  } finally {
    hooks.deregister()
  }
})

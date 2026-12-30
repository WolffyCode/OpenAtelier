/** Load the built ESM exports without falling back to modules in the enclosing checkout. */
import assert from 'node:assert/strict'
import { createRequire, isBuiltin, registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { markdownParts } from './web.mjs'

const workspace = new URL('../../../packages/oa/', import.meta.url)
const store = realpathSync(new URL('node_modules/.pnpm', workspace)) + sep

async function loadPackage(dir, name, { runtime, modules = [], bundled = {}, builtins = false } = {}) {
  const pkg = new URL(dir + '/', workspace)
  const load = createRequire(new URL('package.json', pkg))
  const lib = realpathSync(new URL('lib', pkg)) + sep
  assert.equal(lib, fileURLToPath(new URL('lib/', pkg)))
  const dependencies = modules.map(module => {
    const path = realpathSync(new URL('node_modules/' + module, pkg)) + sep
    if (module.startsWith('@openatelier/')) return join(path, 'lib') + sep
    assert(path.startsWith(store))
    return path
  })
  // What a third-party module brings along lies next to it in the store.
  for (const [module, parts] of Object.entries(bundled)) {
    const path = realpathSync(new URL('node_modules/' + module, pkg))
    assert(path.startsWith(store))
    for (const part of [basename(path), ...parts]) dependencies.push(realpathSync(join(path, '..', part)) + sep)
  }
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context)
      if ((runtime || builtins) && isBuiltin(resolved.url)) return resolved
      const file = realpathSync(fileURLToPath(resolved.url))
      let allowed = file.startsWith(lib)
      if (runtime && file.startsWith(store)) {
        const parent = context.parentURL
        const direct = parent && fileURLToPath(parent).startsWith(lib)
        allowed = !direct || specifier.startsWith('@getpaseo/')
      }
      if (dependencies.some(path => file.startsWith(path))) allowed = true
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

const plugin = '@openatelier/contracts-plugin'
const declarations = await loadPackage('contracts/plugin', plugin)
assert.equal(declarations.parseManifest(declarations.publicManifest).id, 'oa:core')
const api = await loadPackage('contracts/backend', '@openatelier/contracts-backend', { modules: ['zod', plugin, '@getpaseo/protocol'] })
const hello = { type: 'oa:hello', protocol: 'oa:1' }
assert.deepEqual(api.parseClientFrame(hello), hello)
assert.throws(() => api.parseClientFrame({ ...hello, protocol: 'legacy' }), api.BackendError)
const guard = await loadPackage('backend-core/guard', '@openatelier/backend-core-guard', { builtins: true })
const runtime = await loadPackage('paseo-service/runtime', '@openatelier/paseo-service-runtime', { runtime: true })
const home = realpathSync(mkdtempSync(join(tmpdir(), 'oa-runtime-')))
const workspacePath = join(home, 'project')
mkdirSync(workspacePath)
writeFileSync(join(home, 'fixture'), '1')
const dataRoot = join(home, 'data')
mkdirSync(dataRoot, { mode: 0o700 })
const worker = guard.localWorker(dataRoot)
const service = runtime.createPaseoRuntime({
  host: { ...worker, release: worker.stop },
  dataRoot,
  workspacePath,
  launch: async () => ({
    environment: { HOME: home, PATH: '/usr/bin:/bin', TMPDIR: home },
    agents: { providers: {
      sample: {
        enabled: true, extends: 'acp', label: 'Fixture',
        command: [process.execPath, fileURLToPath(new URL('paseo-service/runtime/tests/provider.mjs', workspace))],
        models: [{ id: 'test', label: 'Test' }],
      },
    } },
  }),
})
try {
  const { client, workspace } = await service.connect()
  const { id } = await workspace()
  assert.equal(client.getLastServerInfoMessage()?.version, '0.22.4')
  assert.equal((await client.fetchWorkspace(id))?.workspaceDirectory, workspacePath)
  assert.equal((await client.fetchAgents()).entries.length, 0)
} finally {
  await service.close()
  rmSync(home, { recursive: true })
}
assert.equal(service.status, 'closed')
console.log('Checked built OpenAtelier backend protocol and private runtime')

const contract = '@openatelier/contracts-backend'
const records = '@openatelier/backend-core-records'
const configuration = '@openatelier/backend-core-configuration'
const config = await loadPackage('backend-core/configuration', configuration, { modules: [contract, records, 'zod'], builtins: true })
assert.throws(() => config.readConfiguration({}), api.BackendError)
const layout = '@openatelier/backend-core-layout'
const storage = await loadPackage('backend-core/layout', layout, { modules: [contract, configuration, records], builtins: true })
assert.equal(typeof storage.openCanvas, 'function')
const bridge = await loadPackage('backend-core/paseo-bridge', '@openatelier/backend-core-paseo-bridge', {
  modules: [contract, configuration, layout, '@openatelier/paseo-service-runtime', '@openatelier/backend-core-guard'], builtins: true,
})
await assert.rejects(bridge.startPaseoBridge({}), api.BackendError)
console.log('Checked built OpenAtelier configuration and bridge')

const browser = await loadPackage('frontend/backend-client', '@openatelier/frontend-backend-client', {
  modules: [contract,plugin],
})
assert.equal(typeof browser.connectBackend, 'function')
const gateway = await loadPackage('backend-service/gateway', '@openatelier/backend-service-gateway', {
  modules: [contract, plugin, records, '@openatelier/backend-core-plugin-manager', '@openatelier/backend-service-plugin-runtime', 'ws'], builtins: true,
})
assert.equal(typeof gateway.startGateway, 'function')
console.log('Checked built OpenAtelier gateway and browser client')

const chat = await loadPackage('plugins/chat', '@openatelier/plugin-chat/model', { modules: [contract] })
const model = chat.createChatModel()
try {
  assert.equal(model.getSnapshot().session.target, null)
  assert.equal(chat.canSend(model.getSnapshot()), false)
  model.commands.composer.setText('  fixture  ')
  const failure = { name: 'Error', code: 'oa:error.unauthorized', message: 'Authentication required' }
  model.reportConnectionFailure(failure)
  assert.deepEqual(model.getSnapshot().session.error, failure)
  assert.equal(model.getSnapshot().composer.text, '  fixture  ')
} finally {
  await model.dispose()
}
console.log('Checked built OpenAtelier chat model')

// Messages are parsed by the package of controls, which the shell shares.
const drawing = {
  modules: [contract, plugin, '@openatelier/frontend-ui-base'],
  bundled: {
    '@openatelier/frontend-ui-base/node_modules/markdown-it': markdownParts,
    '@openatelier/frontend-ui-base/node_modules/fuzzysort': [], '@openatelier/frontend-ui-base/node_modules/pinyin-pro': [],
  },
}
const views = await loadPackage('plugins/chat', '@openatelier/plugin-chat/views', drawing)
assert.equal(typeof views.mountChatContent, 'function')
console.log('Checked built OpenAtelier chat views')

const ui = await loadPackage('frontend/ui-base', '@openatelier/frontend-ui-base', {
  modules: [plugin], bundled: { 'markdown-it': markdownParts, fuzzysort: [], 'pinyin-pro': [] },
})
assert.equal(typeof ui.Shortcuts, 'function')
assert.equal(typeof ui.menu, 'function')
console.log('Checked built OpenAtelier front-end primitives')

const catalog = await loadPackage('plugins/chat', '@openatelier/plugin-chat/manifest',{ modules: [plugin] })
assert.equal(declarations.parseManifest(catalog.chatManifest).id,'oa:chat')
const contribution = await loadPackage('plugins/chat','@openatelier/plugin-chat/plugin', drawing)
assert(contribution.chatPlugin,'Missing the official chat plugin')
const cli = await loadPackage('../../openatelier/apps/cli','@openatelier/cli',{modules:[plugin],builtins:true})
assert.equal(typeof cli.runCommand,'function')
console.log('Checked plugin manifests, chat contribution and CLI')

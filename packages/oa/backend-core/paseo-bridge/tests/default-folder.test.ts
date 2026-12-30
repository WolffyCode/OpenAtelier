import { stubConfiguration } from './local.ts'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { methods, remoteError, type Args } from '@openatelier/contracts-backend'
import { resolveFolder, type PaseoConnection, type PaseoRuntime } from '@openatelier/paseo-service-runtime'
import { bind } from '../src/bridge.ts'

async function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-send-folder-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dataRoot = join(root, 'data')
  const parent = join(root, 'mount')
  const original = join(root, 'original')
  const other = join(root, 'other')
  const cwd = join(original, 'project')
  for (const dir of [dataRoot, cwd, join(other, 'project')]) mkdirSync(dir, { recursive: true, mode: 0o700 })
  symlinkSync(original, parent)
  const config = stubConfiguration(join(parent, 'project'), dataRoot)
  const native = new Error('opaque native rejection')
  const calls: Args<typeof methods.create>[0][] = []
  const beforeDispatch: { run?(): void } = {}
  const nativeStart: { run?(): void } = {}
  const client: Partial<PaseoConnection['client']> = {
    async createAgent(input) {
      calls.push(input)
      nativeStart.run?.()
      throw native
    },
  }
  const connection: PaseoConnection = {
    observeCreation: assert.fail, serverId: 'test', ended: new AbortController().signal,
    async workspace() {
      const path = resolveFolder(config)
      return { id: path === cwd ? 'original' : 'other', cwd: path }
    },
    client: client as PaseoConnection['client'],
  }
  const runtime: PaseoRuntime = {
    status: 'online', request: run => run(), async start() {}, async close() {},
    async connect() {
      beforeDispatch.run?.()
      return connection
    },
  }
  const bridge = bind(config, runtime)
  t.after(bridge.close)
  const backend = bridge.backend(new AbortController().signal)
  const { workspace } = await backend[methods.bootstrap]()
  assert.equal(workspace?.cwd, cwd)
  const input: Args<typeof methods.create>[0] = { workspaceId: 'original', cwd, provider: 'codex', initialPrompt: 'private' }
  const failure = { code: 'oa:error.workspace-changed', defaultDirectory: config.workspacePath }
  return { root, parent, other, cwd, calls, native, beforeDispatch, nativeStart, backend, input, failure }
}

test('the last check follows connection acquisition, and refuses a different real path even after another draft opened', async (t) => {
  const f = await fixture(t)
  f.beforeDispatch.run = () => {
    delete f.beforeDispatch.run
    unlinkSync(f.parent)
    symlinkSync(f.other, f.parent)
  }
  await assert.rejects(f.backend[methods.create](f.input), f.failure)
  const next = (await f.backend[methods.bootstrap]()).workspace!
  assert.equal(next.cwd, join(f.other, 'project'))
  await assert.rejects(f.backend[methods.create](f.input), f.failure)
  assert.equal(f.calls.length, 0)
  const request = { ...f.input, workspaceId: next.id, cwd: next.cwd }
  await assert.rejects(f.backend[methods.create](request), error => error === f.native)
  assert.equal(f.calls[0], request)
})

test('removal, missing permissions and both kinds of link never reach create, a same-path replacement does', async (t) => {
  const { cwd, other, backend, input, calls, native, failure } = await fixture(t)
  const submit = () => backend[methods.create](input)
  chmodSync(cwd, 0)
  try { await assert.rejects(submit(), failure) } finally { chmodSync(cwd, 0o700) }
  renameSync(cwd, cwd + '-parked')
  await assert.rejects(submit(), failure)
  for (const target of [other, other + '-missing', cwd + '-parked']) {
    symlinkSync(target, cwd)
    await assert.rejects(submit(), failure)
    unlinkSync(cwd)
  }
  assert.equal(calls.length, 0)
  mkdirSync(cwd)
  await assert.rejects(submit(), error => error === native)
  assert.deepEqual(calls, [input])
})

test('if creation itself loses the directory, the original failure survives and the bridge never replays the request', async (t) => {
  const f = await fixture(t)
  f.nativeStart.run = () => renameSync(f.cwd, f.cwd + '-parked')
  await assert.rejects(f.backend[methods.create](f.input), (error) => {
    assert.ok(error instanceof Error)
    assert.equal(error.cause, f.native)
    const failure = remoteError(error)
    assert.equal(failure.code, f.failure.code)
    assert.equal(failure.defaultDirectory, f.failure.defaultDirectory)
    assert.deepEqual(failure.cause, remoteError(f.native))
    return true
  })
  assert.deepEqual(f.calls, [f.input])
})

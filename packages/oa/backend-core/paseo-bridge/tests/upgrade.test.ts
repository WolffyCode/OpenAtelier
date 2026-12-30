/** A real daemon survives each short-lived backend. Only the fixture CLI receives messages. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { methods } from '@openatelier/contracts-backend'
import { readConfiguration } from '@openatelier/backend-core-configuration'
import { createPaseoRuntime, type ProcessHost } from '@openatelier/paseo-service-runtime'
import { bind } from '../src/bridge.ts'
import { fixture, layoutBackend, localHost, received, setup, tail, type Served } from './local.ts'

function delivered() {
  return received().filter(row => row.method === 'turn/start').map(row => row.input[0].text)
}

for (const prompt of ['hold', 'ask']) {
  test('replace only after ' + prompt + ' finishes and admit a send once during cutover', async (t) => {
    const { config } = readConfiguration(fixture(t))
    const worker = localHost(config.dataRoot)
    let stopping = false
    const resume = Promise.withResolvers<void>()
    const environments: (string | undefined)[] = []
    const host: ProcessHost = {
      ...worker, async release() {},
      start(program) {
        environments.push(program.env.FIXTURE_LOGIN)
        return worker.start(program)
      },
      async stop() {
        stopping = true
        await resume.promise
        await worker.stop()
      },
    }
    function start(version: string) {
      const runtime = createPaseoRuntime({ ...config, host, build: version })
      const bridge = bind(config, runtime)
      const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
      return { backend, close: bridge.close }
    }
    const login = join(process.env.HOME!, '.zprofile')
    writeFileSync(login, 'export FIXTURE_LOGIN=first\n')
    let running = start('first')
    try {
      const input = await setup(t, running.backend)
      const { agentId } = input
      await running.backend[methods.create]({ ...input, initialPrompt: prompt })
      const agent = async () => (await running.backend[methods.get]({ agentId }))!.agent
      await t.waitFor(async () => {
        assert.deepEqual(delivered(), [prompt])
        if (prompt === 'ask') assert.equal((await agent()).pendingPermissions.length, 1)
        else assert.equal((await agent()).status, 'running')
      })
      const original = await worker.get()
      for (const version of ['second', 'third']) {
        await running.close()
        running = start(version)
        await running.backend[methods.bootstrap]()
        assert.deepEqual(await worker.get(), original)
      }
      const { backend } = running
      const source = backend[methods.watchQueue](agentId)
      const off = source.subscribe(() => {}, assert.fail)
      try {
        await t.waitFor(() => assert.deepEqual(source.getSnapshot()?.data?.items, []))
        writeFileSync(login, 'export FIXTURE_LOGIN=latest\n')
        if (prompt === 'ask') {
          const pending = (await agent()).pendingPermissions[0]!
          await backend[methods.respond](agentId, pending.id, { behavior: 'allow' })
        } else writeFileSync(join(process.env.HOME!, 'reply'), '')
        await t.waitFor(() => assert.ok(stopping), { timeout: 10_000 })
        const sent = backend[methods.send](agentId, 'during upgrade', { messageId: randomUUID() })
        resume.resolve()
        await sent
        assert.notDeepEqual(await worker.get(), original)
        assert.deepEqual(environments, ['first', 'latest'])
        assert.ok(JSON.parse(readFileSync(join(config.dataRoot, 'paseo.lock'), 'utf8')).launchDigest)
        await t.waitFor(async () => {
          assert.equal((await agent()).status, 'idle')
          assert.deepEqual(delivered(), [prompt, 'during upgrade'])
          assert.deepEqual(source.getSnapshot()?.data?.items, [])
        }, { timeout: 10_000 })
        const history = await backend[methods.fetch](agentId, tail)
        assert.equal(history.entries.filter(row => row.item.type === 'user_message').length, 2)
      } finally { off() }
    } finally {
      resume.resolve()
      await running.close()
      await worker.stop()
    }
  })
}

test('a broken source and a failed fresh login leave the previous agent usable until both recover', async (t) => {
  const settings = fixture(t)
  const providerSource = join(process.env.OA_DATA_ROOT!, '..', 'providers.json')
  const login = join(process.env.HOME!, '.zprofile')
  const repair = () => writeFileSync(providerSource, JSON.stringify({ agents: { providers: { codex: { enabled: true } } } }))
  repair()
  const { config } = readConfiguration({ ...settings, providerSource })
  const worker = localHost(config.dataRoot)
  const host = { ...worker, async release() {} }
  const failures: string[] = []
  function start(build: string) {
    const runtime = createPaseoRuntime({ ...config, host, build, deferred(reason) { if (reason) failures.push(reason) } })
    const bridge = bind(config, runtime)
    const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    return { backend, close: bridge.close }
  }
  let running = start('first')
  try {
    const input = await setup(t, running.backend)
    const { agentId } = input
    const idle = () => t.waitFor(async () =>
      assert.equal((await running.backend[methods.get]({ agentId }))?.agent.status, 'idle'))
    await running.backend[methods.create]({ ...input, initialPrompt: 'before' })
    await idle()
    const original = await worker.get()
    await running.close()
    writeFileSync(providerSource, '{')
    running = start('second')
    await running.backend[methods.bootstrap]()
    await t.waitFor(() => assert.ok(failures.length))
    for (const text of ['still here', 'also here']) {
      await running.backend[methods.send](agentId, text, { messageId: randomUUID() })
      await idle()
    }
    assert.deepEqual(delivered(), ['before', 'still here', 'also here'])
    assert.deepEqual(await worker.get(), original)
    writeFileSync(login, 'exit 1\n')
    repair()
    await t.waitFor(() => assert.ok(failures.length > 1), { timeout: 12_000 })
    assert.deepEqual(await worker.get(), original)
    writeFileSync(login, 'export FIXTURE_LOGIN=repaired\n')
    await t.waitFor(async () => {
      const current = await worker.get()
      assert.ok(current && current.pid !== original?.pid)
    }, { timeout: 20_000 })
    await running.backend[methods.send](agentId, 'after', { messageId: randomUUID() })
    await idle()
    assert.deepEqual(delivered(), ['before', 'still here', 'also here', 'after'])
  } finally {
    await running.close()
    await worker.stop()
  }
})

for (const scenario of ['recheck', 'retry'] as const) {
  test('a replacement preserves new work and the verified login during ' + scenario, async (t) => {
    const { config } = readConfiguration(fixture(t))
    const worker = localHost(config.dataRoot)
    const gate = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const attempts: (string | undefined)[] = []
    const login = join(process.env.HOME!, '.zprofile')
    const reply = join(process.env.HOME!, 'reply')
    const failed = Promise.withResolvers<string>()
    let armed = false
    let stops = 0
    const host: ProcessHost = {
      ...worker, async release() {},
      async get() {
        if (armed) {
          armed = false
          gate.resolve()
          await resume.promise
        }
        return worker.get()
      },
      async start(program) {
        attempts.push(program.env.FIXTURE_LOGIN)
        if (scenario === 'retry' && attempts.length === 2) throw new Error('private diagnostic')
        return worker.start(program)
      },
      async stop() { stops++; await worker.stop() },
    }
    function open(build: string) {
      const runtime = createPaseoRuntime({ ...config, host, build, deferred(reason) { if (reason) failed.resolve(reason) } })
      const bridge = bind(config, runtime)
      const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
      return { backend, close: bridge.close, runtime }
    }
    writeFileSync(login, 'export FIXTURE_LOGIN=old\n')
    let running = open('first')
    try {
      const input = await setup(t, running.backend)
      const { agentId } = input
      await running.backend[methods.create]({ ...input, initialPrompt: 'hold' })
      await t.waitFor(() => assert.deepEqual(delivered(), ['hold']))
      const previous = await worker.get()
      await running.close()
      running = open('second')
      const { backend, runtime } = running
      await backend[methods.bootstrap]()
      const { client } = await runtime.connect()
      writeFileSync(login, 'export FIXTURE_LOGIN=fresh\n')
      armed = true
      writeFileSync(reply, '')
      await gate.promise
      if (scenario === 'recheck') {
        // A schedule can start inside Paseo without passing through the backend's admission check.
        rmSync(reply)
        await client.sendAgentMessage(agentId, 'hold', { messageId: randomUUID() })
        await t.waitFor(() => assert.deepEqual(delivered(), ['hold', 'hold']))
        resume.resolve()
        const current = await backend[methods.get]({ agentId })
        assert.equal(current?.agent.status, 'running')
        assert.equal(stops, 0)
        assert.deepEqual(await worker.get(), previous)
        writeFileSync(reply, '')
        await t.waitFor(async () => {
          const next = await worker.get()
          assert.ok(next && next.pid !== previous?.pid)
        }, { timeout: 15_000 })
        assert.equal(stops, 1)
        assert.deepEqual(delivered(), ['hold', 'hold'])
      } else {
        resume.resolve()
        const reason = await failed.promise
        assert.match(reason, /^对话服务没起来/)
        assert.doesNotMatch(reason, /原来的|private diagnostic/)
        writeFileSync(login, 'exit 1\n')
        await backend[methods.send](agentId, 'retry once', { messageId: randomUUID() })
        await t.waitFor(() => assert.deepEqual(delivered(), ['hold', 'retry once']), { timeout: 10_000 })
        assert.deepEqual(attempts, ['old', 'fresh', 'fresh'])
        assert.equal(stops, 1)
      }
    } finally {
      resume.resolve()
      await running.close()
      await worker.stop()
    }
  })
}

test('a rejected launch plan can be corrected without restarting the backend or opening a window', async (t) => {
  const settings = fixture(t)
  const providerSource = join(process.env.OA_DATA_ROOT!, '..', 'providers.json')
  function publish(label: string) {
    writeFileSync(providerSource, JSON.stringify({ agents: { providers: { codex: { enabled: true, label } } } }))
  }
  publish('original')
  const { config } = readConfiguration({ ...settings, providerSource })
  const worker = localHost(config.dataRoot)
  const labels: string[] = []
  const host: ProcessHost = {
    ...worker, async release() {},
    async start(program) {
      const file = join(config.dataRoot, 'paseo/config.json')
      const { label } = JSON.parse(readFileSync(file, 'utf8')).agents.providers.codex
      labels.push(label)
      if (label === 'rejected') throw new Error('private diagnostic')
      return worker.start(program)
    },
  }
  const failed = Promise.withResolvers<string>()
  const first = createPaseoRuntime({ ...config, host })
  const next = createPaseoRuntime({ ...config, host, deferred(reason) { if (reason) failed.resolve(reason) } })
  try {
    await first.start()
    await first.close()
    publish('rejected')
    await next.start()
    assert.match(await failed.promise, /^对话服务没起来/)
    publish('corrected')
    await t.waitFor(async () => assert.ok(await worker.get()), { timeout: 18_000 })
    assert.deepEqual(labels, ['original', 'rejected', 'corrected'])
    assert.ok(await (await next.connect()).workspace())
  } finally {
    await first.close()
    await next.close()
    await worker.stop()
  }
})

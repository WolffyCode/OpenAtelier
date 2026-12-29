/** Exercise adapter inheritance with the real server and synthetic provider commands. */
import { fork } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { readDaemonInstance } from '@getpaseo/server/daemon-control'
import { expect, test, vi, type TestContext } from 'vitest'
import { createPaseoRuntime, type PaseoConnection, type PaseoRuntimeOptions } from '../src/index.ts'

vi.mock('node:child_process', async (original) => {
  const commands = await original<{ fork: typeof fork }>()
  return { ...commands, fork: vi.fn(commands.fork) }
})

const alpha = 'custom-alpha'
const beta = 'custom-beta'
const alphaModel = 'fixture-alpha[1m]'
const betaModel = 'fixture-beta'

function profiles() {
  return {
    [alpha]: {
      extends: 'claude', enabled: true, label: 'Fixture A',
      models: [{ id: alphaModel, label: 'A', isDefault: true }], disallowedTools: ['FixtureTool'],
      env: { ANTHROPIC_AUTH_TOKEN: randomUUID(), ANTHROPIC_BASE_URL: 'https://alpha.invalid' },
    },
    [beta]: {
      extends: 'codex', enabled: true, label: 'Fixture B',
      models: [{ id: betaModel, label: 'B', isDefault: true }],
      env: { OPENAI_API_KEY: randomUUID(), OPENAI_BASE_URL: 'https://beta.invalid' },
    },
  }
}

function checkDisk(root: string, privateValues: string[], read: (path: string) => Buffer = readFileSync) {
  function scan(directory: string) {
    for (const path of readdirSync(directory)) {
      const file = join(directory, path)
      const stat = lstatSync(file)
      if (stat.isDirectory() && path !== 'node_modules') scan(file)
      if (!stat.isFile()) continue
      const contents = read(file)
      expect(privateValues.some(value => contents.includes(value)), 'provider material on disk').toBe(false)
    }
  }
  // A writer can rename a temporary file between enumeration and open. Require one complete pass.
  for (let attempt = 1; ; attempt++) {
    try {
      scan(root)
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || attempt >= 5) throw error
    }
  }
}

test('a racing rename rescans the published file and never suppresses a credential finding', (context) => {
  const root = mkdtempSync('/tmp/oa-scan-')
  context.onTestFinished(() => rmSync(root, { recursive: true }))
  const temporary = join(root, '.pending')
  const target = join(root, 'published')
  const marker = randomUUID()
  writeFileSync(temporary, marker)
  const read = (path: string) => {
    if (path === temporary) renameSync(temporary, target)
    return readFileSync(path)
  }
  expect(() => checkDisk(root, [marker], read)).toThrow('provider material on disk')
  writeFileSync(target, 'clean')
  renameSync(target, temporary)
  checkDisk(root, [marker], read)
  const denied = vi.fn(() => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) })
  expect(() => checkDisk(root, [marker], denied)).toThrow('denied')
  expect(denied).toHaveBeenCalledOnce()
  expect(() => checkDisk(root, [marker], () => readFileSync(temporary))).toThrow('ENOENT')
})

function setup(context: TestContext, ids: (typeof alpha | typeof beta)[] = [alpha, beta]) {
  const root = realpathSync(mkdtempSync('/tmp/oa-profiles-'))
  const workspacePath = join(root, 'project')
  const dataRoot = join(root, 'data')
  const home = join(dataRoot, 'paseo')
  const bin = join(root, 'bin')
  const marker = join(root, 'events')
  for (const path of [workspacePath, dataRoot, bin]) mkdirSync(path, { mode: 0o700 })
  writeFileSync(join(root, 'fixture'), '1')
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dirname, 'derived.mjs')}" ${name} "$@"\n`, { mode: 0o700 })
  }
  const providers = profiles()
  const tokens = [providers[alpha].env.ANTHROPIC_AUTH_TOKEN, providers[beta].env.OPENAI_API_KEY, randomUUID()]
  const privateValues = [...tokens, providers[alpha].env.ANTHROPIC_BASE_URL, providers[beta].env.OPENAI_BASE_URL]
  const options: PaseoRuntimeOptions = {
    dataRoot, workspacePath, providers: Object.fromEntries(ids.map(id => [id, providers[id]])),
    environment: {
      HOME: root, PATH: `${bin}:/usr/bin:/bin`, ANTHROPIC_API_KEY: tokens[2], CODEX_API_KEY: tokens[2],
      PASEO_HOME: join(root, 'decoy'), OA_PARENT_SENTINEL: tokens[2],
    },
  }
  let exposed = false
  function inspect(payload: unknown) {
    const serialized = JSON.stringify(payload)
    if (serialized && privateValues.some(value => serialized.includes(value))) exposed = true
  }
  const runtime = createPaseoRuntime(options)
  context.onTestFinished(async () => {
    await runtime.close()
    expect(exposed, 'provider material in startup arguments or on the private wire').toBe(false)
    expect(existsSync(join(home, 'paseo.pid'))).toBe(false)
    expect(lstatSync(join(dataRoot, 'paseo.lock')).isFile()).toBe(true)
    checkDisk(root, privateValues)
    expect(events().some(item => item.leak)).toBe(false)
    rmSync(root, { recursive: true, force: true })
  })
  function events() {
    if (!existsSync(marker)) return []
    return readFileSync(marker, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  }
  async function connect() {
    const connection = await runtime.connect()
    const { client } = connection
    client.subscribeRawMessages(inspect)
    const pid = (await readDaemonInstance(home))?.pid
    expect(pid).toBeDefined()
    const launch = vi.mocked(fork).mock.calls.at(-1)
    expect(launch !== undefined).toBe(true)
    inspect(launch)
    const config = (await client.getDaemonConfig()).config
    inspect(config)
    expect(Object.keys(config.providers).filter(id => config.providers[id]?.enabled).sort()).toEqual(ids)
    if (ids.includes(alpha)) expect(config.providers[alpha]?.disallowedTools).toEqual(['FixtureTool'])
    await vi.waitFor(async () => {
      const snapshot = await client.getProvidersSnapshot({ cwd: workspacePath })
      inspect(snapshot)
      for (const id of ids) {
        const selected = snapshot.entries.find(entry => entry.provider === id)
        expect(selected?.enabled).toBe(true)
        expect(selected?.source).toBe('custom')
        expect(selected?.status).toBe('ready')
        expect(!!selected?.error).toBe(false)
        expect(selected?.models?.some(model => model.id === providers[id].models[0]?.id)).toBe(true)
      }
    }, { timeout: 10_000 })
    return connection
  }
  async function start(connection: PaseoConnection, id: typeof alpha | typeof beta) {
    const model = id === alpha ? alphaModel : betaModel
    const agent = await connection.client.createAgent({
      agentId: randomUUID(), provider: id, model, modeId: id === alpha ? 'default' : 'auto',
      cwd: workspacePath, workspaceId: connection.workspaceId, initialPrompt: 'fixture',
      idempotencyKey: randomUUID(), clientMessageId: randomUUID(),
    })
    inspect(agent)
    expect(agent.provider).toBe(id)
    expect(agent.model).toBe(model)
    return agent.id
  }
  function verify(count: number) {
    const records = events()
    expect(records.some(item => item.leak || item.missing)).toBe(false)
    for (const [name, token] of [['claude', tokens[0]], ['codex', tokens[1]]] as const) {
      const identity = createHash('sha256').update(token!).digest('hex')
      const receipts = records.filter(item => item.name === name && item.received)
      expect(receipts).toHaveLength(count)
      expect(receipts.every(item => item.identity === identity)).toBe(true)
      const routes = records.filter(item => item.name === name && (item.thread || (name === 'claude' && item.received)))
      expect(routes).toHaveLength(count)
      expect(routes.every(item => item.model && item.address && (name === 'claude' ? item.tools : item.route))).toBe(true)
    }
  }
  function checkFiles() {
    checkDisk(root, privateValues)
    const directory = vi.mocked(fork).mock.calls.at(-1)?.[2]?.env?.TMPDIR
    if (!directory?.startsWith('/tmp/oa-paseo-')) throw new Error('Missing fixture runtime directory')
    checkDisk(directory, privateValues)
  }
  return { root, options, connect, start, checkFiles, verify, inspect, home, events }
}

test('each selected adapter alone receives its credential across reload, reconnect and daemon restart', async (context) => {
  const { connect, start, verify, checkFiles, home } = setup(context)
  let current = await connect()
  for (let i = 1; i <= 3; i++) {
    await current.client.patchDaemonConfig({ idleRuntimeCleanup: false })
    await current.client.reloadDaemonConfig()
    const ids = await Promise.all([start(current, alpha), start(current, beta)])
    await vi.waitFor(() => verify(i), { timeout: 10_000 })
    for (const id of ids) {
      await vi.waitFor(async () => {
        expect((await current.client.fetchAgent(id))?.agent.status).toBe('idle')
      }, { timeout: 10_000 })
      await current.client.fetchAgentTimeline(id)
    }
    checkFiles()
    if (i === 3) break
    const previous = current
    if (i === 1) await previous.client.close()
    else {
      const owner = await readDaemonInstance(home)
      if (!owner || owner.serverId !== previous.serverId) throw new Error('Missing private daemon')
      process.kill(owner.pid, 'SIGTERM')
      await vi.waitFor(() => {
        expect(previous.ended.aborted).toBe(true)
        expect(() => process.kill(owner.pid, 0)).toThrow()
      }, { timeout: 15_000 })
    }
    current = await connect()
    expect(current.serverId).toBe(previous.serverId)
    expect(current.workspaceId).toBe(previous.workspaceId)
  }
}, 70_000)

test('invalid selections fail before publishing settings or launching commands', async (context) => {
  const { options, home } = setup(context)
  const { [alpha]: a, [beta]: b } = profiles()
  const rejected: PaseoRuntimeOptions['providers'][] = [
    { [alpha]: a, other: a },
    { [alpha]: a, [beta]: b, third: b },
    { [alpha]: a, codex: { enabled: true } },
    { [alpha]: a, claude: b },
    { acp: a },
    { constructor: b },
    { [alpha]: { ...a, extends: 'codex' } },
    { [beta]: { ...b, env: { ...b.env, PATH: '/bin' } } },
    { [alpha]: { ...a, env: { ...a.env, ANTHROPIC_AUTH_TOKEN: '' } } },
    { [alpha]: { ...a, env: { ...a.env, ANTHROPIC_AUTH_TOKEN: 'a\nb' } } },
    { [alpha]: { ...a, env: { ...a.env, ANTHROPIC_BASE_URL: 'http://fixture.invalid' } } },
    { [alpha]: { ...a, env: { ...a.env, ANTHROPIC_BASE_URL: 'https://a@fixture.invalid' } } },
    { [alpha]: { ...a, env: { ...a.env, ANTHROPIC_BASE_URL: 'https://fixture.invalid?x' } } },
    { [alpha]: { ...a, env: { ...a.env, ANTHROPIC_BASE_URL: 'https://fixture.invalid#x' } } },
    { [beta]: { ...b, command: ['untrusted'] } },
    { [alpha]: { ...a, label: ' ' } },
    { [alpha]: { ...a, label: b.env.OPENAI_API_KEY }, [beta]: b },
    { [alpha]: { ...a, models: [] } },
    { [alpha]: { ...a, models: [...a.models, ...a.models] } },
    { [alpha]: { ...a, disallowedTools: [''] } },
    { [beta]: { ...b, options: {} } },
    { [beta]: { ...b, params: {} } },
    { [beta]: { ...b, additionalModels: [] } },
  ]
  for (const providers of rejected) {
    const service = createPaseoRuntime({ ...options, providers })
    try {
      await expect(service.connect().then(() => true)).rejects.toMatchObject({ code: 'oa:runtime.configuration' })
    } finally {
      await service.close()
    }
    expect(existsSync(join(home, 'config.json'))).toBe(false)
  }
})

test('ordinary command failures carry diagnostics without provider credentials', async (context) => {
  const { root, connect, start, inspect, events, checkFiles } = setup(context)
  const connection = await connect()
  writeFileSync(join(root, 'fail'), '1')
  const agentId = await start(connection, alpha)
  await vi.waitFor(async () => {
    const agent = await connection.client.fetchAgent(agentId)
    inspect(agent)
    expect(agent?.agent.status).toBe('error')
  }, { timeout: 10_000 })
  const history = await connection.client.fetchAgentTimeline(agentId)
  inspect(history)
  expect(JSON.stringify(history).includes('fixture command rejected')).toBe(true)
  const error = await start(connection, beta).catch((failure: Error) => failure)
  expect(error instanceof Error).toBe(true)
  inspect(String(error))
  expect(String(error).includes('fixture command rejected')).toBe(true)
  checkFiles()
  for (const name of ['claude', 'codex']) {
    expect(events().some(item => item.name === name && item.failed)).toBe(true)
  }
}, 45_000)

test('a single selected family never starts a credentialed command for the other family', async (context) => {
  const { connect, start, events } = setup(context, [beta])
  const connection = await connect()
  await start(connection, beta)
  await vi.waitFor(() => expect(events().some(item => item.name === 'codex' && item.received)).toBe(true))
  expect(events().some(item => item.name === 'claude' && item.credential)).toBe(false)
}, 30_000)

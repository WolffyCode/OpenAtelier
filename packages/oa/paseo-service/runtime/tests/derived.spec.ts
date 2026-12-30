/** Exercise adapter inheritance with the real server and synthetic provider commands. */
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { readDaemonInstance } from '@getpaseo/server/daemon-control'
import { expect, test, vi, type TestContext } from 'vitest'
import { createPaseoRuntime, type PaseoConnection, type PaseoRuntimeOptions, type ProcessHost } from '../src/index.ts'
import { localHost, type FixtureSettings } from './host.ts'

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

/** Only the daemon's own configuration may hold credentials, readable by nobody else. */
function checkConfiguration(home: string) {
  expect(lstatSync(home).mode & 0o777).toBe(0o700)
  expect(lstatSync(join(home, 'config.json')).mode & 0o777).toBe(0o600)
}

function checkDisk(root: string, privateValues: string[], read: (path: string) => Buffer = readFileSync) {
  function scan(directory: string) {
    for (const path of readdirSync(directory)) {
      const file = join(directory, path)
      const stat = lstatSync(file)
      if (stat.isDirectory() && path !== 'node_modules') scan(file)
      if (!stat.isFile() || file === join(root, 'data/paseo/config.json')) continue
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
  const fixtures = join(import.meta.dirname, '../../../backend-core/paseo-bridge/tests')
  const shared = readFileSync(join(fixtures, 'provider.mjs'), 'utf8')
  const expected: Record<string, string> = {}
  for (const name of ['claude', 'codex']) {
    const script = join(bin, name + '.mjs')
    expected[name + '.mjs'] = shared
    writeFileSync(script, shared)
    writeFileSync(script + '.json', JSON.stringify({ family: name, model: name === 'claude' ? alphaModel : betaModel,
      turns: [{ prompt: 'exercise tools', steps: [{ type: 'hold' }] }], fallback: { steps: [{ type: 'text', text: 'finished' }] } }))
    expected[name] = `#!/bin/sh\nexec "${process.execPath}" --import "${join(import.meta.dirname, 'derived.mjs')}" "${script}" "$@"\n`
    writeFileSync(join(bin, name), expected[name]!, { mode: 0o700 })
  }
  const path = execFileSync(process.execPath, [join(fixtures, 'commands.ts'), bin], {
    input: JSON.stringify(expected), encoding: 'utf8',
  })
  const providers = profiles()
  const tokens = [providers[alpha].env.ANTHROPIC_AUTH_TOKEN, providers[beta].env.OPENAI_API_KEY, randomUUID()]
  const privateValues = [...tokens, providers[alpha].env.ANTHROPIC_BASE_URL, providers[beta].env.OPENAI_BASE_URL]
  const programs: Parameters<ProcessHost['start']>[0][] = []
  const host = localHost(dataRoot)
  const options: PaseoRuntimeOptions = {
    host: { ...host, start(program) {
      programs.push(program)
      return host.start(program)
    } },
    dataRoot, workspacePath,
    launch: async () => ({
      environment: { HOME: root, PATH: path, TMPDIR: root, SHELL: '/bin/sh', PASEO_HOME: join(root, 'decoy') },
      agents: { providers: Object.fromEntries(ids.map(id => [id, providers[id]])) },
    }),
  }
  // The backend's own environment must not be mixed into the explicitly supplied login.
  for (const key of ['ANTHROPIC_API_KEY', 'CODEX_API_KEY', 'OA_PARENT_SENTINEL']) vi.stubEnv(key, tokens[2])
  context.onTestFinished(() => { vi.unstubAllEnvs() })
  let exposed = false
  function inspect(payload: unknown) {
    const serialized = JSON.stringify(payload)
    if (serialized && privateValues.some(value => serialized.includes(value))) exposed = true
  }
  // The bridge forwards neither the daemon's configuration nor its change events. Everything else can reach a page.
  function inspectWire(message: { type: string; payload?: { status?: string } }) {
    const isConfiguration = message.type.includes('daemon_config') || message.payload?.status === 'daemon_config_changed'
    if (!isConfiguration) inspect(message)
  }
  const runtime = createPaseoRuntime(options)
  context.onTestFinished(async () => {
    await runtime.close()
    expect(exposed, 'provider material in the launch, the process table or a message that can reach a page').toBe(false)
    expect(existsSync(join(home, 'paseo.pid'))).toBe(false)
    const lock = join(dataRoot, 'paseo.lock')
    if (programs.length) expect(lstatSync(lock).isFile()).toBe(true)
    else expect(existsSync(lock)).toBe(false)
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
    client.subscribeRawMessages(message => inspectWire(message as Parameters<typeof inspectWire>[0]))
    const pid = (await readDaemonInstance(home))?.pid
    expect(pid).toBeDefined()
    expect(programs.length).toBeGreaterThan(0)
    inspect(programs)
    inspect(execFileSync('/bin/ps', ['-Eww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }))
    const config = (await client.getDaemonConfig()).config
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
  async function start(connection: PaseoConnection, id: typeof alpha | typeof beta, initialPrompt = 'fixture') {
    const model = id === alpha ? alphaModel : betaModel
    const agent = await connection.client.createAgent({
      agentId: randomUUID(), provider: id, model, modeId: id === alpha ? 'default' : 'auto',
      cwd: workspacePath, workspaceId: (await connection.workspace()).id, initialPrompt,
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
    checkConfiguration(home)
    checkDisk(root, privateValues)
    const directory = JSON.parse(readFileSync(join(dataRoot, 'paseo.lock'), 'utf8')).stage.directory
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
  }
}, 70_000)

test('invalid selections fail before publishing settings or launching commands', async (context) => {
  const { options, home } = setup(context)
  const start = vi.spyOn(options.host, 'start')
  const { [alpha]: a, [beta]: b } = profiles()
  const rejected: FixtureSettings['providers'][] = [
    { [alpha]: a, claude: b }, { acp: a }, { constructor: b },
    { [alpha]: { ...a, extends: 'other' } },
    { [alpha]: { ...a, label: ' ' } },
    { [alpha]: { ...a, command: [] } },
    { [beta]: { ...b, models: [{ id: '', label: 'Invalid' }] } },
  ]
  for (const providers of rejected) {
    const service = createPaseoRuntime({ ...options, launch: async () => ({ ...await options.launch(), agents: { providers } }) })
    try {
      await expect(service.connect().then(() => true)).rejects.toMatchObject({ code: 'oa:runtime.configuration' })
    } finally {
      await service.close()
    }
    expect(start).not.toHaveBeenCalled()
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

test('both CLIs can invoke all four groups and delegate in the current workspace', async (context) => {
  const { root, connect, start, events } = setup(context)
  writeFileSync(join(root, 'tools'), '1')
  writeFileSync(join(root, 'project/sample'), 'sample')
  const connection = await connect()
  const workspace = await connection.workspace()
  const parents = await Promise.all(([alpha, beta] as const).map(id => start(connection, id, 'exercise tools')))
  await vi.waitFor(() => {
    expect(events().filter(row => row.child)).toHaveLength(4)
  }, { timeout: 12000 })
  writeFileSync(join(root, 'reply'), '1')
  const records = events()
  expect(records.some(row => row.creationFailed || row.transportFailed)).toBe(false)
  expect(records.find(row => row.terminal !== undefined)?.terminal).toBe(true)
  const lists = records.filter(row => row.names)
  expect(lists).toHaveLength(2)
  expect(new Set(lists[0].names).size).toBe(70)
  expect(lists[0].names).toEqual(lists[1].names)
  for (const [index, name] of ['claude', 'codex'].entries()) {
    const rows = records.filter(row => row.name === name)
    expect(rows.find(row => row.names)?.names).toEqual(expect.arrayContaining([
      'create_agent', 'list_schedules', 'unsubscribe_change_request', 'browser_new_tab',
    ]))
    expect(rows.find(row => row.noHost !== undefined)).toMatchObject({ schedules: true, removed: false, noHost: true })
    const children = rows.filter(row => row.child)
    expect(children.map(row => [row.detached, row.subscribed])).toEqual([[false, true], [true, false]])
    for (const { child, detached } of children) {
      const snapshot = (await connection.client.fetchAgent(child))!.agent
      expect(snapshot.provider).toBe(beta)
      expect(snapshot.cwd).toBe(workspace.cwd)
      expect(snapshot.workspaceId).toBe(workspace.id)
      expect(snapshot.labels?.['paseo.parent-agent-id']).toBe(detached ? undefined : parents[index])
    }
    await vi.waitFor(() => {
      expect(events().some(row => row.reader === children[0].child && row.read)).toBe(true)
      const reports = events().filter(row => row.parent === parents[index])
      expect(reports.map(row => row.reported)).toContain(children[0].child)
      expect(reports.map(row => row.reported)).not.toContain(children[1].child)
    }, { timeout: 10000 })
  }
}, 45000)

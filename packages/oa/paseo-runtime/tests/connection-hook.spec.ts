/** What the runtime's plugin adds as the daemon opens an agent, asked directly. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { test } from 'vitest'
import type { PluginServerContext, PluginSessionOpenRequest } from '@getpaseo/plugin/server'
import contribute from '../plugin/index.server.ts'
import { launchMetadataKey, movedMetadataPrefix, sessionMetadataKey, supplierMetadataKey } from '../src/supplier-names.ts'

type Hook = (event: { request: PluginSessionOpenRequest }) => Promise<PluginSessionOpenRequest>
type Handlers = Map<string, (input: unknown, context?: unknown) => unknown>

/** @param handlers Collects what the Host can call, by its name.
 * @param hooks Collects the hooks, by theirs.
 * @returns The hook that opens an agent, on a daemon whose Host has handed nothing over.
 */
function openingHook(handlers: Handlers = new Map(), hooks = new Map<string, unknown>()): Hook {
  const context: Pick<PluginServerContext, 'handle' | 'addHook'> = {
    handle: ({ name }: { readonly name: string }, handler: unknown) => {
      handlers.set(name, handler as (input: unknown, context?: unknown) => unknown)
      return () => {}
    },
    addHook: (name: string, hook: unknown) => {
      hooks.set(name, hook)
      return () => {}
    },
  }
  contribute(context as PluginServerContext)
  return hooks.get('agent.open.before') as Hook
}

const capabilities = { tools: true, disabledTools: [], appendSystemPrompt: true, mcpServers: true }

const usual = (environment: Record<string, string>, ...words: string[]) =>
  ({ starts: { usual: { environment, arguments: words }, byModel: {} } })
/** @param provider The daemon's provider of an agent.
 * @returns The agent's own account there, which takes nothing.
 */
const own = (provider: string) => ({ provider, supplierId: 'official', label: 'Own', isOffered: true, ...usual({}) })

/** @param purpose What the agent is opened for.
 * @param metadata Its metadata.
 * @returns What the daemon asks the hook.
 */
function opening(purpose: PluginSessionOpenRequest['purpose'], metadata: PluginSessionOpenRequest['metadata']): { request: PluginSessionOpenRequest } {
  return {
    request: {
      agentId: 'agent-1', workspaceId: null, provider: 'claude', cwd: '/work', reason: 'resume', purpose, title: null, background: false,
      labels: {}, metadata, capabilities, tools: [], env: { LANG: 'C' }, mcpServers: {},
    },
  }
}

test('reading history starts no command and needs nothing handed over', async () => {
  const open = openingHook()
  const { request } = opening('history', { [supplierMetadataKey]: 'work' })
  assert.deepEqual(await open({ request }), request)
  await assert.rejects(open(opening('interactive', { [supplierMetadataKey]: 'work' })), /This connection has no key/)
})

test('a Session that moves starts on the connection it goes to, and on the one it had where it did not move to', async () => {
  const handlers = new Map() as Handlers
  const hook = openingHook(handlers)
  handlers.get('supply')?.({ provider: 'claude', supplierId: 'glm', environment: { ON: 'glm' } })
  handlers.get('supply')?.({ provider: 'codex', supplierId: 'official', environment: { ON: 'codex' } })
  const metadata = { [supplierMetadataKey]: 'glm', [`${movedMetadataPrefix}codex`]: { suppliers: [{ supplierId: 'relay' }, { supplierId: 'official' }] } }
  const on = async (provider: string) => (await hook({ request: { ...opening('interactive', metadata).request, provider } })).env.ON
  assert.deepEqual([await on('claude'), await on('codex')], ['glm', 'codex'])
  // Never the user's own account in place of a connection it does not know.
  await assert.rejects(on('codex-0123456789ab'), /This connection has no key/)
})

test('the CLI starts in the Session directory without the private runtime path or id override', async () => {
  const handlers = new Map() as Handlers
  const hook = openingHook(handlers)
  handlers.get('connect')?.({ base: 'codex', connections: [own('codex')] })
  const { request } = opening('interactive', {})
  const { wrap } = await hook({ request: { ...request, provider: 'codex' } })
  assert.ok(wrap)
  const [shell, ...args] = wrap
  assert.ok(shell)
  const script = 'console.log(JSON.stringify([process.cwd(), process.env.PWD, process.env.OLDPWD, '
    + 'Object.keys(process.env).filter(key => key.startsWith("PASEO_")), process.argv.slice(1)]))'
  const cwd = realpathSync(import.meta.dirname)
  const out = execFileSync(shell, [
    ...args, process.execPath, '-e', script, 'app-server', '-c', 'shell_environment_policy.set.PASEO_AGENT_ID="agent-1"',
    '-c', 'projects={"a b"={trust_level="trusted"}}',
  ], {
    env: { PASEO_AGENT_ID: 'agent-1', PASEO_AGENT_CWD: cwd, PASEO_HOME: '/private', PASEO_WORKSPACE_ID: 'w' }, encoding: 'utf8',
  })
  assert.deepEqual(JSON.parse(out), [cwd, cwd, null, [], ['app-server', '-c', 'projects={"a b"={trust_level="trusted"}}']])
})

/** What the Host hands over for the Session `s` on the agent's own account. */
const forOne = { sessionId: 's', provider: 'claude', supplierId: 'official', requestId: 'r', holdId: 'hold', forMs: 1000 }

test('the imported process starts with its prepared arguments, instructions, tools and connection', async () => {
  const handlers = new Map() as Handlers
  const hook = openingHook(handlers)
  handlers.get('hold')?.({ holdId: 'hold' }, { push: () => Promise.resolve() })
  handlers.get('supply')?.({ provider: 'claude', supplierId: 'relay', environment: { REGION: 'east' } })
  const mcpServers = { docs: { command: 'serve-docs', args: [] } }
  await handlers.get('prepare')?.({
    ...forOne, supplierId: 'relay', arguments: ['--disallowedTools=Write'], instructions: 'Inspect only.', mcpServers, settings: '{"flag":true}',
  })
  const labels = { [sessionMetadataKey]: 's', [supplierMetadataKey]: 'relay' }
  const request = { ...opening('interactive', {}).request, reason: 'import' as const, labels }
  const result = await hook({ request })
  assert.deepEqual(result.appendSystemPrompt, ['Inspect only.'])
  assert.deepEqual(result.mcpServers, mcpServers)
  assert.equal(result.env.REGION, 'east')
  assert.match(result.wrap?.join(' ') ?? '', /disallowedTools=Write/u)
  assert.match(result.wrap?.join(' ') ?? '', /"flag":true/u)
  await handlers.get('release')?.({ sessionId: 's', requestId: 'r' })
  await assert.rejects(hook({ request }), /not known/u)
})

test('the settings of a connection and those of the daemon are given as one, and the daemon\'s win', async () => {
  const handlers = new Map() as Handlers
  const hook = openingHook(handlers)
  handlers.get('hold')?.({ holdId: 'hold' }, { push: () => Promise.resolve() })
  handlers.get('supply')?.({ provider: 'claude', supplierId: 'official', environment: { REGION: 'east' } })
  handlers.get('supply')?.({ provider: 'other', supplierId: 'official', environment: { REGION: 'west' } })
  const argumentsWith = async (settings: string | undefined, given: readonly string[]) => {
    await handlers.get('prepare')?.({
      ...forOne, arguments: ['--last'], instructions: '', mcpServers: {}, ...settings === undefined ? {} : { settings },
    })
    const { wrap, env } = await hook(opening('interactive', { [launchMetadataKey]: {}, [sessionMetadataKey]: 's' }))
    assert.equal(env.REGION, 'east')
    const [shell, ...words] = wrap ?? []
    assert.ok(shell)
    const script = 'console.log(JSON.stringify(process.argv.slice(1)))'
    return JSON.parse(execFileSync(shell, [...words, process.execPath, '-e', script, 'x', ...given], { encoding: 'utf8' })) as string[]
  }
  const own = JSON.stringify({ fastMode: false, language: "it's" })
  assert.deepEqual(await argumentsWith(undefined, ['a']), ['x', 'a', '--last'])
  assert.deepEqual(await argumentsWith(own, ['a']), ['x', 'a', '--last', '--settings', own])
  const merged = await argumentsWith(own, ['--settings', '{"fastMode":true}', 'b'])
  assert.deepEqual(merged.slice(0, -1), ['x', 'b', '--last', '--settings'])
  assert.deepEqual(JSON.parse(merged.at(-1) ?? ''), { fastMode: true, language: "it's" })
})

test('a command of a connection starts in place of the agent\'s with the daemon\'s arguments, for its own agent alone', async () => {
  const handlers = new Map() as Handlers
  const hook = openingHook(handlers)
  const script = 'console.log(JSON.stringify(process.argv.slice(1)))'
  handlers.get('supply')?.({ provider: 'codex', supplierId: 'work', environment: {}, command: [process.execPath, '-e', script, 'own'] })
  const { request } = opening('interactive', { [supplierMetadataKey]: 'work' })
  const { wrap: [shell = '', ...words] = [] } = await hook({ request: { ...request, provider: 'codex' } })
  // Codex is told what to do by a word, Claude by options alone; a runtime may run its script.
  for (const given of [['app-server', '-c', 'a=1'], ['--resume', 's']]) {
    for (const found of [['/bin/agent'], ['/bin/node', '/lib/agent.js']]) {
      assert.deepEqual(JSON.parse(execFileSync(shell, [...words, ...found, ...given], { encoding: 'utf8' })), ['own', ...given])
    }
  }
  await assert.rejects(hook({ request }), /This connection has no key/)
})

/** What a wrapped start gives the command. */
function argumentsOf({ wrap }: PluginSessionOpenRequest, ...given: string[]): string[] {
  const [shell, ...words] = wrap ?? []
  assert.ok(shell)
  const script = 'console.log(JSON.stringify(process.argv.slice(1)))'
  return JSON.parse(execFileSync(shell, [...words, process.execPath, '-e', script, 'x', ...given], { encoding: 'utf8' })) as string[]
}

type Creation = (event: { request: object }) => Promise<{ metadata: Record<string, unknown> }>
const relay = {
  provider: 'claude-0123456789ab', supplierId: 'relay', label: 'Relay', isOffered: true, places: { HOME_OF: '/relay' }, settings: '{"a":1}',
  starts: { usual: { environment: { KEY: 'one' }, arguments: ['--usual'] }, byModel: { big: { environment: { KEY: 'one', WINDOW: '9' }, arguments: ['--big'] } } },
}

test('an agent the daemon creates itself becomes a Session on the connection of its provider, with what a start there takes', async () => {
  const handlers = new Map() as Handlers
  const hooks = new Map<string, unknown>()
  const open = openingHook(handlers, hooks)
  const create = hooks.get('agent.create.before') as Creation
  const creating = (provider: string, metadata = {}, model = 'small') => create({ request: { config: { provider, model, cwd: '/work' }, metadata, workspaceId: null } })
  // Nothing is guessed before the Host said which connections there are.
  await assert.rejects(creating('claude'), /does not offer/u)
  const keyless = { ...own('claude-ffffffffffff'), supplierId: 'keyless', label: 'Keyless', starts: undefined }
  const off = { ...relay, provider: 'claude-aaaaaaaaaaaa', supplierId: 'off', label: 'Off', isOffered: false }
  handlers.get('connect')?.({ base: 'claude', connections: [own('claude'), relay, keyless, off] })
  const made = await creating(relay.provider)
  const { [sessionMetadataKey]: id, ...rest } = made.metadata
  assert.match(String(id), /^[0-9a-f-]{36}$/u)
  assert.deepEqual(rest, { [supplierMetadataKey]: 'relay', 'oa.places': relay.places, 'oa.model': 'small' })
  assert.deepEqual(Object.keys((await creating('claude')).metadata), [sessionMetadataKey, 'oa.model'])
  await assert.rejects(creating(keyless.provider), /Keyless cannot be started/u)
  await assert.rejects(creating(off.provider), /does not offer .* Use one of these: claude \(Own\), claude-0123456789ab \(Relay\)/u)
  await assert.rejects(creating('codex'), /does not offer/u)
  // One the directory made is as it said.
  const reserved = { [sessionMetadataKey]: 'reserved' }
  assert.deepEqual((await creating(off.provider, reserved)).metadata, reserved)

  const opened = async (metadata: Record<string, unknown>, provider = relay.provider, labels = {}) => (
    open({ request: { ...opening('interactive', metadata as never).request, provider, labels, reason: 'refresh' } })
  )
  const small = await opened(made.metadata)
  assert.equal(small.env.KEY, 'one')
  assert.deepEqual(argumentsOf(small, 'a'), ['x', 'a', '--usual', '--settings', '{"a":1}'])
  const big = await opened({ ...made.metadata, 'oa.model': 'big' })
  assert.deepEqual([big.env.WINDOW, argumentsOf(big, 'a').slice(0, 3)], ['9', ['x', 'a', '--big']])
  // An agent may give the ones it creates any label, which never leads to another key.
  assert.equal((await opened({ [sessionMetadataKey]: 'x' }, 'claude', { [supplierMetadataKey]: 'relay' })).env.KEY, undefined)
  // A key that changed holds from the next start on, and a connection that is gone starts nothing.
  handlers.get('supply')?.({ provider: relay.provider, supplierId: 'relay', environment: { KEY: 'one' } })
  handlers.get('connect')?.({ base: 'claude', connections: [own('claude'), { ...relay, ...usual({ KEY: 'two' }) }] })
  assert.equal((await opened(made.metadata)).env.KEY, 'two')
  handlers.get('connect')?.({ base: 'claude', connections: [own('claude')] })
  await assert.rejects(opened(made.metadata), /This connection has no key/u)
})

test('an agent the daemon starts for itself on the provider of a connection never runs on the user\'s own account', async () => {
  const handlers = new Map() as Handlers
  const hook = openingHook(handlers)
  const { request } = opening('interactive', {})
  await assert.rejects(hook({ request }), /This connection has no key/u)
  handlers.get('connect')?.({ base: 'claude', connections: [own('claude'), relay] })
  assert.equal((await hook({ request })).env.KEY, undefined)
  assert.equal((await hook({ request: { ...request, provider: relay.provider } })).env.KEY, 'one')
  await assert.rejects(hook({ request: { ...request, provider: 'claude-ffffffffffff' } }), /This connection has no key/u)
})

test('the Host is asked for what a Session brings when the daemon starts it by itself, even before the Host connects', async () => {
  const handlers = new Map() as Handlers
  const hook = openingHook(handlers)
  const session = opening('interactive', { [launchMetadataKey]: {}, [sessionMetadataKey]: 's' })
  handlers.get('connect')?.({ base: 'claude', connections: [own('claude')] })
  const openingSession = hook(session)
  const asked: unknown[] = []
  const push = (event: unknown) => {
    asked.push(event)
    const given = { ...forOne, arguments: ['--brought'], instructions: 'Be brief.', mcpServers: {} }
    void handlers.get('prepare')?.(given)
    return Promise.resolve()
  }
  handlers.get('hold')?.({ holdId: 'hold' }, { push })
  const started = await openingSession
  assert.deepEqual([asked, started.appendSystemPrompt, argumentsOf(started, 'a')], [[{ agentId: 'agent-1', provider: 'claude' }], ['Be brief.'], ['x', 'a', '--brought']])
})

test('a Session that is opened as a new one elsewhere takes nothing handed over for where it was, and says why it cannot go there', async () => {
  const handlers = new Map() as Handlers
  const hook = openingHook(handlers)
  const answer: { reason?: string } = {}
  const push = (event: unknown) => {
    const { agentId } = event as { agentId: string }
    if (answer.reason === undefined) void handlers.get('prepare')?.({ ...forOne, provider: 'claude-work', supplierId: 'work', arguments: ['--there'], instructions: '', mcpServers: {} })
    else void handlers.get('refuse')?.({ agentId, reason: answer.reason })
    return Promise.resolve()
  }
  handlers.get('hold')?.({ holdId: 'hold' }, { push })
  await handlers.get('prepare')?.({ ...forOne, arguments: ['--here'], instructions: '', mcpServers: {} })
  await handlers.get('supply')?.({ provider: 'claude-work', supplierId: 'work', environment: { ACCOUNT: 'work' } })
  // The daemon still gives the metadata of before.
  const { request } = opening('interactive', { [sessionMetadataKey]: 's' })
  const moving = { request: { ...request, provider: 'claude-work', reason: 'create' as const } }
  const started = await hook(moving)
  assert.deepEqual([started.env.ACCOUNT, argumentsOf(started, 'a')], ['work', ['x', 'a', '--there']])
  answer.reason = 'No key is stored for this connection'
  await assert.rejects(hook({ request: { ...moving.request, provider: 'claude-else' } }), /No key is stored for this connection/u)
})

/** What the runtime's plugin adds as the daemon opens an agent, asked directly. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { test } from 'vitest'
import type { PluginServerContext, PluginSessionOpenRequest } from '@getpaseo/plugin/server'
import contribute from '../plugin/index.server.ts'
import { launchMetadataKey, movedMetadataPrefix, sessionMetadataKey, supplierMetadataKey } from '../src/supplier-names.ts'

type Hook = (event: { request: PluginSessionOpenRequest }) => Promise<PluginSessionOpenRequest>

/** @param handlers Collects what the Host can call, by its name.
 * @returns The hook, on a daemon whose Host has handed nothing over.
 */
function openingHook(handlers = new Map<string, (input: unknown) => unknown>()): Hook {
  const hooks: Hook[] = []
  const context: Pick<PluginServerContext, 'handle' | 'addHook'> = {
    handle: ({ name }: { readonly name: string }, handler: unknown) => {
      handlers.set(name, handler as (input: unknown) => unknown)
      return () => {}
    },
    addHook: (_name: string, hook: unknown) => {
      hooks.push(hook as Hook)
      return () => {}
    },
  }
  contribute(context as PluginServerContext)
  return hooks[0]!
}

const capabilities = { tools: true, disabledTools: [], appendSystemPrompt: true, mcpServers: true }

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
  const handlers = new Map<string, (input: unknown) => unknown>()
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
  const hook = openingHook()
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

test('the settings of a connection and those of the daemon are given as one, and the daemon\'s win', async () => {
  const handlers = new Map<string, (input: unknown) => unknown>()
  const hook = openingHook(handlers)
  handlers.get('hold')?.({ holdId: 'hold' })
  handlers.get('supply')?.({ provider: 'claude', supplierId: 'official', environment: { REGION: 'east' } })
  handlers.get('supply')?.({ provider: 'other', supplierId: 'official', environment: { REGION: 'west' } })
  const argumentsWith = async (settings: string | undefined, given: readonly string[]) => {
    await handlers.get('prepare')?.({
      sessionId: 's', requestId: 'r', holdId: 'hold', forMs: 1000, arguments: ['--last'], instructions: '', mcpServers: {}, ...settings === undefined ? {} : { settings },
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
  const handlers = new Map<string, (input: unknown) => unknown>()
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

/** What the runtime's plugin adds as the daemon opens an agent, asked directly. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { PluginServerContext, PluginSessionOpenRequest } from '@getpaseo/plugin/server'
import contribute from '../plugin/index.server.ts'
import { placesMetadataKey, supplierMetadataKey } from '../src/supplier-names.ts'

type Hook = (event: { request: PluginSessionOpenRequest }) => Promise<PluginSessionOpenRequest>

/** @returns The hook, on a daemon whose Host has handed nothing over. */
function openingHook(): Hook {
  const hooks: Hook[] = []
  const context: Pick<PluginServerContext, 'handle' | 'addHook'> = {
    handle: () => () => {},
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

test('reading history looks where the connection kept it, starts no command and needs nothing handed over', async () => {
  const open = openingHook()
  const kept = await open(opening('history', { [supplierMetadataKey]: 'work', [placesMetadataKey]: { CLAUDE_CONFIG_DIR: '/accounts/7' } }))
  assert.deepEqual([kept.env, kept.wrap], [{ LANG: 'C', CLAUDE_CONFIG_DIR: '/accounts/7' }, undefined])
  // One without a place of its own is read from the agent's own directory.
  assert.deepEqual((await open(opening('history', { [supplierMetadataKey]: 'relay' }))).env, { LANG: 'C' })
  await assert.rejects(open(opening('interactive', { [supplierMetadataKey]: 'work' })), /This connection has no key/)
})

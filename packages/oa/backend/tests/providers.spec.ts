import { describe, expect, it, vi } from 'vitest'
import { MASKED_ENV } from '@openatelier/backend-contract'
import { maskConfig, removeProvider, saveProvider } from '../src/providers/index.ts'
import { claudeProvider, codexProvider, newProviderId } from '../src/providers/templates.ts'

const relay = { label: 'Relay', enabled: true, address: 'https://sample.invalid', key: 'fixture' }
const id = 'claude-relay'
const titles = [{ provider: id, model: 'sample' }, { provider: 'codex' }]

describe('provider settings', () => {
  it('allocates from a required name and avoids occupied ids, including disabled entries', () => {
    expect(newProviderId('claude', ' GLM ', new Set())).toBe('claude-glm')
    expect(newProviderId('codex', 'Codex / A__B', new Set())).toBe('codex-a-b')
    expect(newProviderId('claude', 'GLM', new Set(['claude-glm', 'claude-glm-2', 'claude-glm-4']))).toBe('claude-glm-3')
    expect(newProviderId('codex', '中文', new Set())).toBe('codex-custom')
    expect(newProviderId('claude', 'Claude', new Set())).toBe('claude-custom')
    expect(() => newProviderId('claude', '  ', new Set())).toThrow('Missing provider label')
    expect(() => claudeProvider({ ...relay, label: '' })).toThrow('Missing provider label')
    expect(() => codexProvider({ ...relay, label: '  ' })).toThrow('Missing provider label')
  })

  it('leaves model selection to Claude and only uses explicit aliases', () => {
    const models = [{ id: 'sample', label: 'Sample', thinkingOptions: [{ id: 'high', label: 'High' }] }]
    expect(claudeProvider({ ...relay, models })).toEqual({
      extends: 'claude', label: 'Relay', enabled: true, models,
      env: { ANTHROPIC_BASE_URL: relay.address, ANTHROPIC_AUTH_TOKEN: relay.key },
    })
    const env = { ANTHROPIC_DEFAULT_HAIKU_MODEL: 'custom' }
    expect(claudeProvider({ ...relay, keyVariable: 'ANTHROPIC_API_KEY' as const, env }).env).toEqual({
      ...env, ANTHROPIC_BASE_URL: relay.address, ANTHROPIC_API_KEY: relay.key,
    })
  })

  it('leaves the Codex home alone and excludes the relay key from shell commands and snapshots', () => {
    expect(codexProvider(relay)).toEqual({
      extends: 'codex', label: 'Relay', enabled: true,
      env: { OPENAI_BASE_URL: relay.address, OPENAI_API_KEY: relay.key },
      command: ['codex', '-c', 'shell_environment_policy.exclude=["OPENAI_API_KEY"]', '-c', 'features.shell_snapshot=false'],
    })
  })

  it('preserves the user-specified launcher, model additions and visibility', () => {
    const settings = {
      label: 'Local', enabled: false, command: ['launcher', 'run'],
      additionalModels: [{ id: 'extra', label: 'Extra' }], shownModels: ['extra'],
    }
    expect(claudeProvider(settings)).toEqual({ ...settings, extends: 'claude' })
    expect(codexProvider(settings).command?.slice(0, 2)).toEqual(settings.command)
  })
})

type Config = Parameters<typeof maskConfig>[0]
const saved = { ...claudeProvider(relay), env: { A: 'one', B: 'two' } }

function config(): Config {
  return {
    providers: { [id]: structuredClone(saved), codex: { env: { C: 'three' } } },
    metadataGeneration: { providers: titles },
    pluginsEnabled: true, plugins: {}, envOverrides: { D: 'four' },
    mcp: { injectIntoAgents: false }, browserTools: { enabled: false }, autoArchiveAfterMerge: false,
    enableTerminalAgentHooks: false, appendSystemPrompt: '',
  }
}

function connection(current = config()) {
  const response = { requestId: 'test', config: current }
  return {
    getDaemonConfig: vi.fn().mockResolvedValue(response),
    patchDaemonConfig: vi.fn().mockResolvedValue(response),
    reloadDaemonConfig: vi.fn().mockResolvedValue({ appliedPaths: [] }),
  }
}

describe('provider configuration', () => {
  it('masks every provider and the global environment without mutating the daemon object', () => {
    const original = config()
    const snapshot = structuredClone(original)
    const visible = maskConfig(original)
    expect(visible.providers[id]?.env).toEqual({ A: MASKED_ENV, B: MASKED_ENV })
    expect(visible.providers.codex?.env).toEqual({ C: MASKED_ENV })
    expect(visible.envOverrides).toEqual({ D: MASKED_ENV })
    expect(visible).not.toHaveProperty('plugins')
    expect(visible).not.toHaveProperty('pluginsEnabled')
    expect(original).toEqual(snapshot)
  })

  it('reveals only the template variables of the matching CLI', () => {
    const current = config()
    current.providers[id] = claudeProvider({
      ...relay, env: { ANTHROPIC_MODEL: 'sample', CLAUDE_CONFIG_DIR: 'profiles', CUSTOM: 'private', CODEX_HOME: 'other' },
    })
    current.providers.codex = { env: { CODEX_HOME: 'settings', EXTRA: 'private' } }
    current.providers.other = { env: { ANTHROPIC_MODEL: 'private' } }
    const { providers } = maskConfig(current)
    expect(providers[id]?.env).toEqual({
      ANTHROPIC_MODEL: 'sample', CLAUDE_CONFIG_DIR: 'profiles', ANTHROPIC_BASE_URL: relay.address,
      ANTHROPIC_AUTH_TOKEN: MASKED_ENV, CUSTOM: MASKED_ENV, CODEX_HOME: MASKED_ENV,
    })
    expect(providers.codex?.env).toEqual({ CODEX_HOME: 'settings', EXTRA: MASKED_ENV })
    expect(providers.other?.env).toEqual({ ANTHROPIC_MODEL: MASKED_ENV })
  })

  it.each([
    'https://user@sample.invalid', 'https://:pass@sample.invalid', 'https://sample.invalid/api?name=value',
    'https://sample.invalid/#private', 'invalid',
  ])('hides a sensitive or invalid relay address on both CLIs (%#)', (address) => {
    const current = config()
    current.providers[id] = claudeProvider({ ...relay, address })
    current.providers.other = codexProvider({ ...relay, address })
    const { providers } = maskConfig(current)
    expect(providers[id]?.env).toMatchObject({ ANTHROPIC_BASE_URL: MASKED_ENV })
    expect(providers.other?.env).toEqual({ OPENAI_BASE_URL: MASKED_ENV, OPENAI_API_KEY: MASKED_ENV })
  })

  it('keeps an unchanged address and directory even when the editor masks both', async () => {
    const current = config()
    const entry = codexProvider({ ...relay, env: { CODEX_HOME: 'custom' } })
    current.providers.other = entry
    const client = connection(current)
    const env = { OPENAI_BASE_URL: MASKED_ENV, OPENAI_API_KEY: MASKED_ENV, CODEX_HOME: MASKED_ENV }
    const result = await saveProvider(client, 'other', { ...entry, env })
    expect(client.patchDaemonConfig).toHaveBeenCalledWith({ providers: { other: entry } })
    expect(result.providers.other?.env).toEqual({ ...entry.env, OPENAI_API_KEY: MASKED_ENV })
  })

  it('rejects a masked variable absent on this provider before writing anything', async () => {
    const client = connection()
    await expect(saveProvider(client, id, { ...saved, env: { C: MASKED_ENV } })).rejects.toMatchObject({ code: 'oa/provider-variable-missing' })
    expect(client.patchDaemonConfig).not.toHaveBeenCalled()
    expect(client.reloadDaemonConfig).not.toHaveBeenCalled()
  })

  it('restores a masked value before detecting a deletion and returns the newly read config', async () => {
    const client = connection()
    const after = config()
    after.providers[id] = { ...saved, env: { A: 'one' } }
    client.getDaemonConfig.mockResolvedValueOnce({ config: config() }).mockResolvedValueOnce({ config: after })
    const input = { ...saved, env: { A: MASKED_ENV } }
    const result = await saveProvider(client, id, input)
    expect(client.patchDaemonConfig).toHaveBeenCalledWith({
      providers: { [id]: after.providers[id] }, removeProviders: [id], metadataGeneration: { providers: titles },
    })
    expect(client.reloadDaemonConfig).toHaveBeenCalledTimes(1)
    expect(client.getDaemonConfig).toHaveBeenCalledTimes(2)
    expect(result.providers[id]?.env).toEqual({ A: MASKED_ENV })
    expect(input.env.A).toBe(MASKED_ENV)
  })

  it('recognizes pure deletion below an arbitrary nested object, while arrays replace', async () => {
    const current = config()
    current.providers[id] = { ...saved, options: { extra: { a: true, b: false } } }
    const client = connection(current)
    await saveProvider(client, id, { ...saved, options: { extra: { a: true } } })
    expect(client.patchDaemonConfig).toHaveBeenCalledWith(expect.objectContaining({ removeProviders: [id] }))
    current.providers[id] = { ...saved, shownModels: ['a', 'b'] }
    const next = { ...saved, shownModels: ['a'] }
    await saveProvider(client, id, next)
    expect(client.patchDaemonConfig).toHaveBeenLastCalledWith({ providers: { [id]: next } })
  })

  it('keeps the provider available when a value changes alongside a variable deletion', async () => {
    const client = connection()
    const next = { ...saved, env: { A: 'new' } }
    await saveProvider(client, id, next)
    expect(client.patchDaemonConfig).toHaveBeenCalledWith({ providers: { [id]: next } })
    expect(client.reloadDaemonConfig).toHaveBeenCalledTimes(1)
  })

  it('replaces a provider when dropping a whole field even while changing the label', async () => {
    const current = config()
    current.providers[id] = { ...saved, command: ['launcher'], models: [], description: 'note' }
    const client = connection(current)
    const next = { ...saved, label: 'Changed' }
    await saveProvider(client, id, next)
    expect(client.patchDaemonConfig).toHaveBeenCalledWith({
      providers: { [id]: next }, removeProviders: [id], metadataGeneration: { providers: titles },
    })
  })

  it('only retries the reload, and reports a persistent failure', async () => {
    const client = connection()
    client.reloadDaemonConfig.mockRejectedValue(new Error('offline'))
    await expect(saveProvider(client, id, saved)).rejects.toThrow('offline')
    expect(client.patchDaemonConfig).toHaveBeenCalledTimes(1)
    expect(client.reloadDaemonConfig).toHaveBeenCalledTimes(2)
    expect(client.getDaemonConfig).toHaveBeenCalledTimes(1)
  })

  it('lets removal drop title references and masks the remaining providers', async () => {
    const client = connection()
    const result = await removeProvider(client, id)
    expect(client.patchDaemonConfig).toHaveBeenCalledWith({ removeProviders: [id] })
    expect(result.providers.codex?.env).toEqual({ C: MASKED_ENV })
    expect(client.reloadDaemonConfig).not.toHaveBeenCalled()
  })
})

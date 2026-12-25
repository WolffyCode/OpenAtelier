/** The settings file and the fields above it are the same: each is made from the other, and nothing of either is lost. */
import { expect, it } from 'vitest'
import { fileOf, noticesOf, readFile } from '../src/client/config-file.ts'
import { inputOf, openForm, type ProviderForm } from '../src/client/form.ts'
import type { CliKind, ProviderSettings } from '../src/types.ts'

const words = { window: 'of the default', key: 'apart' }
const MASKED = 'sk-1234•••••••••abcd'

function formOf(kind: CliKind, more: Partial<ProviderSettings> = {}): ProviderForm {
  const provider: ProviderSettings = {
    id: 'relay', name: 'Relay', note: '', way: 'address', isOn: true, isFixed: false, address: 'https://relay.example.invalid', key: { isStored: true, preview: MASKED },
    command: '', directory: '', variables: [], models: [{ id: 'big', name: 'Big', strengths: ['low', 'high'], defaultStrength: 'high', contextWindow: 272_000 }, { id: 'small', name: 'Small', strengths: [] }],
    ...kind === 'deepseek' ? { protocol: 'openai-completions' } : {}, ...more,
  }
  return openForm({ id: 'cli', name: 'CLI', kind, providers: [provider] }, provider, undefined)
}

function edited(form: ProviderForm, change: (text: string) => string): ProviderForm {
  const text = change(fileOf(form, words))
  const reading = readFile(form, text)
  if ('problem' in reading) throw new Error(JSON.stringify(reading.problem))
  return { ...form, draft: { ...form.draft, ...reading.draft }, isChanged: true, areRowsChanged: reading.draft.rows !== undefined }
}

const problemOf = (form: ProviderForm, change: (text: string) => string) => {
  const reading = readFile(form, change(fileOf(form, words)))
  return 'problem' in reading ? [reading.problem.line, reading.problem.why, reading.problem.name] : 'fine'
}

it.each(['claude', 'codex', 'deepseek'] as const)('reads back what it wrote for %s without changing anything', (kind) => {
  const more = kind === 'codex' ? 'web_search = "live"  # mine\n\n[agents]\nmax_depth = 1' : '{"retryPolicy":{"mode":"always"}}'
  const form = formOf(kind, { more })
  expect(inputOf(edited(form, text => text))).toEqual(inputOf(form))
})

it('writes Claude’s settings with the key masked, and keeps what the page has no field for', () => {
  const form = formOf('claude', { aliases: { haiku: 'small' }, variables: [{ name: 'API_TIMEOUT_MS', value: '600000', isStored: false }], more: '{"permissions":{"deny":["WebSearch"]}}' })
  expect(JSON.parse(fileOf(form, words))).toEqual({
    env: {
      ANTHROPIC_BASE_URL: 'https://relay.example.invalid', ANTHROPIC_AUTH_TOKEN: MASKED, ANTHROPIC_MODEL: 'big', CLAUDE_CODE_MAX_CONTEXT_TOKENS: '272000',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'big', ANTHROPIC_DEFAULT_SONNET_MODEL: 'big', ANTHROPIC_DEFAULT_FABLE_MODEL: 'big', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'small', API_TIMEOUT_MS: '600000',
    },
    permissions: { deny: ['WebSearch'] },
  })
  const next = inputOf(edited(form, text => text.replace('"API_TIMEOUT_MS": "600000"', '"API_TIMEOUT_MS": "1", "TEAM_TOKEN": "t"').replace('"WebSearch"', '"WebFetch"')))
  expect(next).toMatchObject({ key: { kind: 'keep' }, aliases: { haiku: 'small' }, more: '{"permissions":{"deny":["WebFetch"]}}', variables: [{ name: 'API_TIMEOUT_MS', value: '1' }, { name: 'TEAM_TOKEN', value: 't' }] })
})

it('takes a new key, another place for it and other models out of Claude’s settings', () => {
  const form = formOf('claude')
  expect(inputOf(edited(form, text => text.replace(MASKED, 'new-key')))).toMatchObject({ key: { kind: 'set', value: 'new-key' } })
  expect(inputOf(edited(form, text => text.replace('ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY')))).toMatchObject({ key: { kind: 'keep' }, keyVariable: 'ANTHROPIC_API_KEY', variables: [] })
  // The families followed the fallback before, so they still do.
  const other = inputOf(edited(form, text => text.replace('"ANTHROPIC_MODEL": "big"', '"ANTHROPIC_MODEL": "small"')))
  expect([other.fallbackModel, other.aliases]).toEqual(['small', undefined])
  expect(inputOf(edited(form, text => text.replace('"ANTHROPIC_DEFAULT_HAIKU_MODEL": "big"', '"ANTHROPIC_DEFAULT_HAIKU_MODEL": "small"'))).aliases).toEqual({ haiku: 'small' })
  expect(inputOf(edited(form, text => text.replace('272000', '500000'))).models[0]?.contextWindow).toBe(500_000)
})

it('never takes the masked key, or a part of it, for a key', () => {
  expect(problemOf(formOf('claude'), text => text.replace('sk-1234•', 'sk-999•'))).toEqual([4, 'masked', 'ANTHROPIC_AUTH_TOKEN'])
  expect(problemOf(formOf('claude'), text => text.replace('"env": {', '"env": { "MY_KEY": "••••",'))).toEqual([2, 'masked', 'MY_KEY'])
  expect(inputOf(edited(formOf('deepseek'), text => text.replace('{', '{ "apiKey": "typed",')))).toMatchObject({ key: { kind: 'set', value: 'typed' } })
})

it('refuses a key anywhere else, and tells its line', () => {
  const codex = formOf('codex')
  const server = (lines: string) => problemOf(codex, text => `${text}\n[mcp_servers.docs]\nurl = "https://docs.example.invalid"\n${lines}\n`)
  const [headers] = [server('http_headers = { Authorization = "Bearer abcdefghijkl" }')]
  expect(headers).toEqual([12, 'secret', 'Authorization'])
  expect(server('experimental_bearer_token = "abc"')).toEqual([12, 'secret', 'experimental_bearer_token'])
  expect(server('env = { DOCS_API_KEY = "abc" }')).toEqual([12, 'secret', 'DOCS_API_KEY'])
  expect(server('args = ["--key", "sk-abcdefghijklmnop"]')).toEqual([12, 'secret', 'args'])
  // The name of a variable is no key, nor is a number of tokens.
  expect(server('bearer_token_env_var = "DOCS_TOKEN"\nenv_http_headers = { Authorization = "DOCS_TOKEN" }\nenv_vars = ["DOCS_API_KEY"]')).toBe('fine')
  expect(problemOf(codex, text => `tool_output_token_limit = 1000\n${text}`)).toBe('fine')
  expect(problemOf(formOf('deepseek'), text => text.replace('{', '{\n"headers": { "X-Api-Key": "abc" },'))).toEqual([2, 'secret', 'X-Api-Key'])
  expect(problemOf(formOf('deepseek'), text => text.replace('{', '{\n"compat": { "maxTokensField": "max_tokens", "promptCacheKeyMode": "none" },'))).toBe('fine')
  expect(problemOf(formOf('claude'), text => text.replace('{', '{\n"apiKeyHelper": "/bin/key",'))).toBe('fine')
  expect(problemOf(formOf('claude'), text => text.replace('{', '{\n"otelHeaders": { "authorization": "x" },'))).toEqual([2, 'secret', 'authorization'])
})

it('writes Codex’s configuration around the user’s own lines, and keeps their comments', () => {
  const more = 'web_search = "disabled"\n\n# small ones\n[agents]\ndefault_subagent_model = "small"\n\n[model_providers.openatelier]\nrequest_max_retries = 9'
  const form = formOf('codex', { more })
  expect(fileOf(form, words)).toBe(`model = "big"
model_provider = "openatelier"
model_context_window = 272000  # of the default
web_search = "disabled"

# small ones
[agents]
default_subagent_model = "small"

[model_providers.openatelier]
name = "Relay"
base_url = "https://relay.example.invalid"
env_key = "OPENATELIER_SUPPLIER_KEY"  # apart
wire_api = "responses"
request_max_retries = 9`)
  expect(edited(form, text => text).draft.more).toBe(more)
  const next = inputOf(edited(form, text => text.replace('"big"', '"small"').replace('name = "Relay"', 'name = "Gate"').replace('272000', '500000').replace('"disabled"', '"live"')))
  expect([next.name, next.models.map(({ id, contextWindow }) => [id, contextWindow]), next.more?.split('\n')[0]]).toEqual(['Gate', [['small', 500_000], ['big', 272_000]], 'web_search = "live"'])
})

it('writes DeepSeek’s provider as JSON, with what is sent for each level', () => {
  const form = formOf('deepseek', { models: [{ id: 'big', name: 'Big', strengths: ['off', 'high'], defaultStrength: 'high', spellings: { high: 'ultra' }, more: '{"input":["text","image"]}' }] })
  expect(JSON.parse(fileOf(form, words))).toEqual({
    displayName: 'Relay', api: 'openai-completions', baseURL: 'https://relay.example.invalid', reasoning: 'high',
    models: [{ id: 'big', name: 'Big', reasoningEfforts: { off: null, high: 'ultra' }, input: ['text', 'image'] }],
  })
  const next = inputOf(edited(form, text => text.replace('"off": null,', '"low": "tiny",').replace('"text",', '').replace('{', '{"headers":{"X-Team":"a"},')))
  expect(next).toMatchObject({ more: '{"headers":{"X-Team":"a"}}', models: [{ id: 'big', strengths: ['low', 'high'], defaultStrength: 'high', spellings: { low: 'tiny', high: 'ultra' }, more: '{"input":["image"]}' }] })
})

it.each([
  ['"api": "openai-completions"', '"api": "smtp"', 'choice', 'api'], ['"contextWindow": 272000', '"contextWindow": "many"', 'number', 'contextWindow'],
  ['"high": "high"', '"huge": "high"', 'choice', 'huge'], ['"id": "small"', '"id": "big"', 'modelTwice', 'id'], ['"id": "small"', '"id": ""', 'modelId', 'models'],
  ['"name": "Small"', '"input": ["sound"]', 'choice', 'input'], ['"displayName": "Relay"', '"displayName": 3', 'text', 'displayName'],
])('says what is wrong with a value of DeepSeek’s provider: %s → %s', (from, to, why, name) => {
  const found = problemOf(formOf('deepseek'), text => text.replace(from, to))
  expect([found[1], found[2]]).toEqual([why, name])
})

it('tells of settings that do nothing where they stand', () => {
  const claude = formOf('claude')
  const told = (form: ProviderForm, change: (text: string) => string) => noticesOf(form, change(fileOf(form, words))).map(({ line, name, why }) => `${String(line)} ${name} ${why}`)
  expect(told(claude, text => text.replace('{', '{\n"webSearch": true, "permissions": { "defaultMode": "plan" },'))).toEqual(['2 webSearch unknown', '2 defaultMode mode'])
  expect(told(formOf('codex'), text => `websearch = "live"\napproval_policy = "never"\n${text.replace('"responses"', '"chat"')}`)).toEqual(['1 websearch unknown', '2 approval_policy mode', '11 wire_api fixed'])
  expect(told(formOf('deepseek'), text => text.replace('{', '{\n"webSearch": true,').replace('"name": "Small"', '"vision": true'))).toEqual(['2 webSearch unknown', '19 vision unknown'])
  expect(told(formOf('deepseek'), text => text)).toEqual([])
})

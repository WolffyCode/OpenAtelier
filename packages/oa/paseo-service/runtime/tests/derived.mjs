/** Local stream-json and app-server fixtures. Save only receipt checks and digests of random test markers. */
import { randomUUID, createHash } from 'node:crypto'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const { HOME, ANTHROPIC_AUTH_TOKEN, OPENAI_API_KEY, ANTHROPIC_BASE_URL, OPENAI_BASE_URL } = process.env
if (!HOME || !existsSync(join(HOME, 'fixture'))) process.exit(1)
const [name, ...args] = process.argv.slice(2)
const claude = name === 'claude'
const key = claude ? ANTHROPIC_AUTH_TOKEN : OPENAI_API_KEY
const endpoint = claude ? ANTHROPIC_BASE_URL : OPENAI_BASE_URL
const other = claude ? OPENAI_API_KEY || OPENAI_BASE_URL : ANTHROPIC_AUTH_TOKEN || ANTHROPIC_BASE_URL
const mark = item => appendFileSync(join(HOME, 'events'), JSON.stringify({ name, ...item }) + '\n')
const audit = input => {
  if (other || (key && JSON.stringify(input).includes(key))) mark({ leak: true })
}
audit(args)
const identity = key && createHash('sha256').update(key).digest('hex')
if (process.env.ANTHROPIC_API_KEY || process.env.CODEX_API_KEY || process.env.OA_PARENT_SENTINEL) mark({ leak: true })
if (!args.includes('--version') && !key) mark({ missing: true })
mark({ credential: !!key })
if (args.includes('--version')) {
  console.log(claude ? '2.1.354 (Claude Code)' : 'codex-cli 0.177.4')
  process.exit(0)
}
if (existsSync(join(HOME, 'fail'))) {
  mark({ failed: true })
  process.stderr.write('fixture command rejected\n')
  process.exit(1)
}
const send = input => process.stdout.write(JSON.stringify(input) + '\n')
const model = claude ? 'fixture-alpha[1m]' : 'fixture-beta'
const session = randomUUID()
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const common = { session_id: session, parent_tool_use_id: null }
for await (const line of createInterface({ input: process.stdin })) {
  const input = JSON.parse(line)
  audit(input)
  if (claude) {
    if (input.type === 'control_request') {
      const response = input.request.subtype === 'initialize'
        ? { mcp_servers_applied: true, commands: [], agents: [], output_style: 'default', available_output_styles: [], models: [], account: {} }
        : {}
      send({ type: 'control_response', response: { subtype: 'success', request_id: input.request_id, response } })
    }
    if (input.type !== 'user') continue
    mark({ identity, address: endpoint === 'https://alpha.invalid', model: args.some(arg => arg.includes(model)), tools: args.some(arg => arg.includes('FixtureTool')), received: true })
    send({ type: 'system', subtype: 'init', ...common, uuid: randomUUID(), cwd: process.cwd(), model, permissionMode: 'default', tools: [], mcp_servers: [], slash_commands: [], agents: [], skills: [], plugins: [] })
    const message = { id: randomUUID(), type: 'message', role: 'assistant', model, stop_reason: 'end_turn', content: [{ type: 'text', text: 'finished' }], usage }
    send({ type: 'assistant', ...common, uuid: randomUUID(), message })
    send({ type: 'result', ...common, uuid: randomUUID(), subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: 'finished', total_cost_usd: 0, usage, modelUsage: {}, permission_denials: [] })
  } else {
    const { id, method, params } = input
    if (id === undefined) continue
    const results = {
      initialize: { userAgent: 'fixture/0.177.4', codexHome: HOME, platformFamily: 'unix', platformOs: 'macos' },
      'model/list': { data: [{ id: model, model, displayName: 'Test', description: '', hidden: false, isDefault: true,
        supportedReasoningEfforts: [{ reasoningEffort: 'low', description: '' }], defaultReasoningEffort: 'low', inputModalities: ['text'] }], nextCursor: null },
      'config/read': { config: {} }, 'collaborationMode/list': { data: [] }, 'thread/list': { data: [], nextCursor: null },
    }
    if (method === 'thread/start') {
      const route = params.config?.model_providers?.[params.config.model_provider]
      mark({ identity, address: endpoint === 'https://beta.invalid' && route?.base_url === endpoint + '/v1',
        route: params.config?.model_provider === 'paseo:custom-beta' && route?.wire_api === 'responses' && route?.env_key === 'OPENAI_API_KEY' && route?.requires_openai_auth === false,
        model: params.model === model, thread: true })
      send({ id, result: { thread: { id: session }, model, approvalPolicy: 'on-request' } })
    } else if (method === 'turn/start') {
      mark({ received: true, identity })
      const turnId = randomUUID()
      const about = { threadId: session, turnId, itemId: randomUUID() }
      const turn = { id: turnId, items: [], status: 'inProgress', error: null }
      send({ id, result: { turn } })
      send({ method: 'turn/started', params: { threadId: session, turn } })
      send({ method: 'item/completed', params: { ...about, item: { id: about.itemId, type: 'agentMessage', text: 'finished' } } })
      send({ method: 'turn/completed', params: { threadId: session, turn: { ...turn, status: 'completed' } } })
    } else send({ id, result: results[method] ?? {} })
  }
}

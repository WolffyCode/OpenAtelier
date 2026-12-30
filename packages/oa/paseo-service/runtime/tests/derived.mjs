/** Audit the shared fixture's input without persisting the provider's private settings. */
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const { HOME, ANTHROPIC_AUTH_TOKEN, OPENAI_API_KEY, ANTHROPIC_BASE_URL, OPENAI_BASE_URL } = process.env
if (!HOME || !existsSync(join(HOME, 'fixture'))) process.exit(1)
const name = basename(process.argv[1], '.mjs')
const args = process.argv.slice(2)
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
if (!args.includes('--version') && existsSync(join(HOME, 'fail'))) {
  mark({ failed: true })
  process.stderr.write('fixture command rejected\n')
  process.exit(1)
}

const model = claude ? 'fixture-alpha[1m]' : 'fixture-beta'
process.on('fixture:request', input => {
  audit(input)
  if (claude && input.type === 'user') {
    mark({ identity, address: endpoint === 'https://alpha.invalid', model: args.some(arg => arg.includes(model)),
      tools: args.some(arg => arg.includes('FixtureTool')), received: true })
  }
  if (input.method === 'thread/start') {
    const { params } = input
    const route = params.config?.model_providers?.[params.config.model_provider]
    mark({ identity, address: endpoint === 'https://beta.invalid' && route?.base_url === endpoint + '/v1',
      route: params.config?.model_provider === 'paseo:custom-beta' && route?.wire_api === 'responses' &&
        route?.env_key === 'OPENAI_API_KEY' && route?.requires_openai_auth === false,
      model: params.model === model, thread: true })
  }
  if (input.method === 'turn/start') mark({ received: true, identity })
})

// Exercise the transport actually supplied to the CLI. Never persist its address, headers or response text.
function codexTransport(config) {
  const server = config.mcp_servers?.paseo ?? config['mcp_servers.paseo']
  const url = new URL(server.url)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/_internal/mcp/agents')) {
    throw new Error('Unexpected fixture endpoint')
  }
  const headers = new Headers(server.http_headers)
  headers.set('accept', 'application/json, text/event-stream')
  headers.set('content-type', 'application/json')
  return async packet => {
    const response = await fetch(url, {
      method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(10000), body: JSON.stringify(packet),
    })
    if (!response.ok) throw new Error('MCP transport failure')
    const session = response.headers.get('mcp-session-id')
    if (session) headers.set('mcp-session-id', session)
    const text = await response.text()
    if (!packet.id) return
    const event = text.split('\n').find(line => line.startsWith('data:'))
    return JSON.parse(event ? event.slice(5) : text).result
  }
}

function claudeTransport(packet) {
  const request_id = crypto.randomUUID()
  const result = Promise.withResolvers()
  function accept(input) {
    if (input.type !== 'control_response' || input.response.request_id !== request_id) return
    process.off('fixture:request', accept)
    result.resolve(input.response.response?.mcp_response?.result)
  }
  if (packet.id) process.on('fixture:request', accept)
  process.stdout.write(JSON.stringify({
    type: 'control_request', request_id, request: { subtype: 'mcp_message', server_name: 'paseo', message: packet },
  }) + '\n')
  if (packet.id) return result.promise
}

async function exercise(send) {
  let id = 0
  const request = (method, params) => send({ jsonrpc: '2.0', id: ++id, method, params })
  const call = (name, args = {}) => request('tools/call', { name, arguments: args })
  await request('initialize', {
    protocolVersion: '2025-06-18', clientInfo: { name: 'fixture', version: '1' }, capabilities: {},
  })
  await send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  const { tools } = await request('tools/list', {})
  mark({ names: tools.map(tool => tool.name).sort() })
  const schedules = await call('list_schedules')
  const watch = await call('unsubscribe_change_request', { url: 'https://github.com/fixture/example/pull/1' })
  const browser = await call('browser_new_tab', { url: 'http://127.0.0.1/' })
  mark({ schedules: !!schedules && !schedules.isError, removed: watch.structuredContent?.removed,
    noHost: JSON.stringify(browser).includes('browser_no_host') &&
      JSON.stringify(browser).includes('No browser automation host is connected.') })
  if (claude) {
    const terminal = await call('create_terminal', { name: 'Fixture' })
    const terminalId = terminal.structuredContent?.id
    const closed = terminalId && await call('kill_terminal', { terminalId })
    mark({ terminal: closed?.structuredContent?.success === true })
  }
  for (const detached of [false, true]) {
    const created = await call('create_agent', {
      title: detached ? 'Independent' : 'Child', provider: 'custom-beta/fixture-beta',
      initialPrompt: detached ? 'independent' : 'read fixture', settings: { modeId: 'auto' },
      ...(detached && { detached }),
    })
    const child = created.structuredContent
    mark({ child: child?.agentId, detached: child?.detached, subscribed: child?.subscribed, creationFailed: !!created.isError })
  }
}

if (existsSync(join(HOME, 'tools'))) {
  let config
  let started = false
  process.on('fixture:request', input => {
    if (input.method === 'thread/start') config = input.params.config
    const content = input.type === 'user' ? input.message.content : input.method === 'turn/start' && input.params.input
    if (!content) return
    const text = typeof content === 'string' ? content : content.map(item => item.text).join('')
    if (text.split('\n')[0] === 'read fixture') {
      mark({ reader: process.env.PASEO_AGENT_ID, read: readFileSync(join(HOME, 'project/sample'), 'utf8') === 'sample' })
    }
    const report = text.match(/<paseo-message kind="agent-notification" [^>]*source-agent-id="([a-f0-9-]+)"/)
    if (report) mark({ reported: report[1], parent: process.env.PASEO_AGENT_ID })
    // The child report can quote the assignment. Only the original request may delegate.
    if (started || text !== 'exercise tools') return
    writeFileSync(join(HOME, name + '.parent'), '1', { flag: 'wx' })
    started = true
    void exercise(claude ? claudeTransport : codexTransport(config)).catch(() => mark({ transportFailed: true }))
  })
}

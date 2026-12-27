/**
 * Stands in for the `claude`, `codex` and `reclaude` commands behind the released daemon, without a model, an account or the
 * network. It speaks as much of their protocols as the daemon needs, keeps transcripts where they would, and notes each start
 * and each message in the file `STAND_IN_LOG` names. The newest line of a message picks the answer: `SAY <words>` says them,
 * `COUNT <n>` counts slowly, `FAIL <words>` ends the turn with them, `LIMIT` ends it as Codex does without an allowance left,
 * `LEAVE <n>` leaves so many commands of Claude Code running; anything else is answered with `ok`. Before that each line
 * `TOOL <server> <tool> <JSON>` calls a tool of an MCP server it was given. In the folder of its files, `signed-out`, `broken`
 * and `slow` have it be so.
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

let [name, ...args] = process.argv.slice(2)
const countMs = 100
const slowMs = 5000
/** As long as Claude Code takes to find that nobody is signed in. */
const refusalMs = 1000

/** The key it was started with, as a note tells it. */
const key = process.env.ANTHROPIC_AUTH_TOKEN ?? process.env.OPENATELIER_SUPPLIER_KEY ?? ''

function note(entry) {
  if (process.env.STAND_IN_LOG) appendFileSync(process.env.STAND_IN_LOG, `${JSON.stringify({ name, key, ...entry })}\n`)
}

/** @returns The calls of tools a message asks for. */
function callsIn(text) {
  return text.split('\n').flatMap((line) => {
    const [, server, tool, input] = /^TOOL (\S+) (\S+) (.*)$/u.exec(line) ?? []
    return server ? [{ id: `call_${randomUUID()}`, server, tool, input: JSON.parse(input) }] : []
  })
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

/** @returns The parts an answer comes in, and why the turn fails, if it does. */
function answerTo(text) {
  // What another agent wrote ends with a mark of the daemon's.
  const newest = text.replace(/\n\n<paseo-message [^>]*\/>$/u, '').trim().split('\n').at(-1)
  const [, word, rest = ''] = /^([A-Z]+)(?: (.*))?$/u.exec(newest) ?? []
  if (word === 'SAY') return { parts: [rest] }
  if (word === 'COUNT') return { parts: Array.from({ length: Number(rest) }, (_, index) => `${index + 1}\n`), isSlow: true }
  if (word === 'FAIL') return { parts: [], failure: rest }
  if (word === 'LIMIT') return { parts: [], failure: 'You have used up your allowance.', failureCode: 'usageLimitExceeded' }
  if (word === 'LEAVE') return { parts: ['ok'], leaves: Number(rest) }
  return { parts: ['ok'] }
}

/** Nobody but the user signs in to it or asks who is signed in, so that is noted, and answered with a failure. The daemon asks
 * every command its version, a launcher as well. */
function refuse() {
  if (args.at(-1) === '--version') process.exit(1)
  note({ kind: 'stray', args })
  process.exit(1)
}

function record(file, entry) {
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${JSON.stringify(entry)}\n`)
}

/** Files under a directory. */
function filesIn(directory) {
  return existsSync(directory) ? readdirSync(directory, { recursive: true, encoding: 'utf8' }).map(file => join(directory, file)) : []
}

function claude() {
  const home = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')
  if (args.includes('--version')) return console.log('2.1.354 (Claude Code)')
  if (args[0] === 'auth') return refuse()
  if (!args.includes('stream-json')) process.exit(1)
  const valueOf = (option) => {
    const joined = args.find(arg => arg.startsWith(`${option}=`))
    return joined?.slice(option.length + 1) ?? (args.includes(option) ? args[args.indexOf(option) + 1] : undefined)
  }
  if (existsSync(join(home, 'broken'))) {
    console.error('this command does not start here')
    process.exit(1)
  }
  const session = valueOf('--resume') ?? valueOf('--session-id') ?? randomUUID()
  let model = valueOf('--model') ?? 'stand-in'
  let fast = JSON.parse(valueOf('--settings') ?? '{}').fastMode === true
  let mode = valueOf('--permission-mode') ?? 'default'
  const file = join(home, 'projects', process.cwd().replaceAll(/[^a-zA-Z0-9]/gu, '-'), `${session}.jsonl`)
  note({ kind: 'start', home, args, session, isResumed: args.some(arg => arg.startsWith('--resume')) })
  const common = () => ({ sessionId: session, cwd: process.cwd(), timestamp: new Date().toISOString(), version: '2.1.354', isSidechain: false, userType: 'external' })
  let last = null
  let stop = new AbortController()
  const init = () => ({
    type: 'system', subtype: 'init', session_id: session, uuid: randomUUID(), cwd: process.cwd(), model, permissionMode: mode, tools: [], mcp_servers: [],
    slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.354', output_style: 'default', agents: [], skills: [], plugins: [],
  })
  const asked = new Map()
  const ask = (request) => {
    const request_id = randomUUID()
    const answer = new Promise((resolve) => { asked.set(request_id, resolve) })
    send({ type: 'control_request', request_id, request })
    return answer
  }
  const callTool = async ({ id, server, tool, input }) => {
    const about = { session_id: session, parent_tool_use_id: null }
    const usage = { input_tokens: 1, output_tokens: 1 }
    const content = [{ type: 'tool_use', id, name: `mcp__${server}__${tool}`, input }]
    send({ type: 'assistant', uuid: randomUUID(), message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model, stop_reason: 'tool_use', stop_sequence: null, usage, content }, ...about })
    const message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: input } }
    const { mcp_response } = await ask({ subtype: 'mcp_message', server_name: server, message })
    const result = mcp_response?.result ?? { isError: true, content: [{ type: 'text', text: 'no such server' }] }
    note({ kind: 'tool', session, tool, isError: result.isError === true, text: result.content[0]?.text })
    const back = { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result.content, is_error: result.isError === true }] }
    send({ type: 'user', uuid: randomUUID(), message: back, ...about })
  }
  const turn = async ({ message, uuid = randomUUID() }) => {
    const blocks = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content
    const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('\n')
    note({ kind: 'message', home, session, model, mode, fast, text, images: blocks.filter(({ type }) => type === 'image').length })
    record(file, { type: 'user', uuid, parentUuid: last, message: { role: 'user', content: blocks }, ...common() })
    send(init())
    send({ type: 'user', message, uuid, session_id: session, parent_tool_use_id: null, isReplay: true })
    for (const call of callsIn(text)) await callTool(call)
    const isSignedOut = existsSync(join(home, 'signed-out'))
    const { parts, isSlow, failure, leaves = 0 } = isSignedOut ? { parts: [], failure: 'Not logged in · Please run /login' } : answerTo(text)
    if (isSignedOut) await delay(refusalMs)
    stop = new AbortController()
    if (text.trim().startsWith('ASK')) {
      const id = `call_${randomUUID()}`
      const options = [{ label: 'Red', description: 'First' }, { label: 'Blue', description: 'Second' }]
      const input = { questions: [{ question: 'Pick a color', header: 'Color', multiSelect: false, options }] }
      const content = [{ type: 'tool_use', id, name: 'AskUserQuestion', input }]
      const usage = { input_tokens: 1, output_tokens: 1 }
      send({ type: 'assistant', uuid: randomUUID(), session_id: session, parent_tool_use_id: null,
        message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model, stop_reason: 'tool_use', content, usage } })
      await Promise.race([
        ask({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: id, input, permission_suggestions: [] }),
        new Promise(resolve => stop.signal.addEventListener('abort', resolve, { once: true })),
      ])
    }
    const usage = { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 }
    const said = []
    const id = `msg_${randomUUID()}`
    const stream = event => send({ type: 'stream_event', event, session_id: session, uuid: randomUUID(), parent_tool_use_id: null })
    if (failure === undefined) {
      stream({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], usage } })
      stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
      for (const part of parts) {
        if (isSlow) await delay(countMs, undefined, { signal: stop.signal }).catch(() => {})
        if (stop.signal.aborted) break
        said.push(part)
        stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } })
      }
    }
    const reply = {
      id, type: 'message', role: 'assistant', model, stop_reason: 'end_turn', stop_sequence: null, usage,
      content: [{ type: 'text', text: failure ?? said.join('') }],
    }
    if (leaves > 0) {
      const tasks = Array.from({ length: leaves }, (_, index) => ({ task_id: `task-${index}`, task_type: 'local_bash', description: `server ${index}` }))
      send({ type: 'system', subtype: 'background_tasks_changed', tasks, session_id: session, uuid: randomUUID() })
    }
    const own = randomUUID()
    const error = isSignedOut ? 'authentication_failed' : 'unknown'
    send({ type: 'assistant', message: reply, session_id: session, uuid: own, parent_tool_use_id: null, ...(failure === undefined ? {} : { error }) })
    record(file, { type: 'assistant', uuid: own, parentUuid: uuid, requestId: `req_${randomUUID()}`, message: reply, ...common() })
    last = own
    const isOver = failure === undefined && !stop.signal.aborted
    send({
      type: 'result', subtype: isOver ? 'success' : 'error_during_execution', is_error: !isOver, duration_ms: 1, duration_api_ms: 1, num_turns: 1,
      result: failure ?? said.join(''), errors: isOver ? [] : [failure ?? 'interrupted'], session_id: session, uuid: randomUUID(), total_cost_usd: 0, usage,
      modelUsage: {}, permission_denials: [], stop_reason: 'end_turn',
    })
  }
  let turns = Promise.resolve()
  createInterface({ input: process.stdin }).on('line', (line) => {
    const message = JSON.parse(line)
    if (message.type === 'control_response') asked.get(message.response.request_id)?.(message.response.response)
    if (message.type === 'user') turns = turns.then(() => turn(message))
    if (message.type !== 'control_request') return
    const { request, request_id } = message
    if (request.subtype === 'set_model') model = request.model ?? model
    if (request.subtype === 'apply_flag_settings' && request.settings.fastMode !== undefined) fast = request.settings.fastMode === true
    if (request.subtype === 'set_permission_mode') mode = request.mode
    if (request.subtype === 'interrupt') stop.abort()
    const response = request.subtype === 'initialize'
      ? { mcp_servers_applied: true, commands: [], agents: [], output_style: 'default', available_output_styles: [], models: [{ value: 'default', displayName: 'Default', description: '' }], account: {} } : {}
    send({ type: 'control_response', response: { subtype: 'success', request_id, response } })
  }).on('close', () => { void turns.then(() => process.exit(0)) })
}

function codex() {
  const home = process.env.CODEX_HOME ?? join(homedir(), '.codex')
  if (args.some(arg => arg.includes('trust_level'))) return refuse()
  if (args.includes('--version')) {
    if (process.env.STAND_IN_VERSION === 'broken') return console.log('codex-cli unknown')
    return console.log(`codex-cli ${process.env.STAND_IN_VERSION ?? '0.177.4'}`)
  }
  if (args[0] === 'login') return refuse()
  if (!args.includes('app-server')) process.exit(1)
  if (existsSync(join(home, 'broken'))) {
    console.error('this command does not start here')
    process.exit(1)
  }
  const threads = new Map()
  const model = {
    id: 'gpt-5.5', model: 'gpt-5.5', displayName: 'GPT-5.5', description: '', hidden: false, isDefault: true, inputModalities: ['text', 'image'],
    supportedReasoningEfforts: ['low', 'high'].map(reasoningEffort => ({ reasoningEffort, description: '' })), defaultReasoningEffort: 'low',
  }
  note({ kind: 'start', home, args })
  const fileOf = (id, directory) => filesIn(join(home, directory)).find(file => file.endsWith(`-${id}.jsonl`))
  const threadOf = id => ({ id, sessionId: id, preview: '', cwd: process.cwd(), modelProvider: 'stand-in', createdAt: 0, updatedAt: 0, status: { type: 'idle' }, turns: [] })
  const opened = (id, params) => ({
    thread: threadOf(id), model: params.model ?? model.id, modelProvider: 'stand-in', cwd: process.cwd(), approvalPolicy: params.approvalPolicy ?? 'on-request',
    approvalsReviewer: 'user', sandbox: { type: 'workspaceWrite', writableRoots: [], networkAccess: false }, reasoningEffort: 'low',
  })
  const failed = message => ({ error: { code: -32600, message } })
  const configs = new Map()
  const callTool = async (about, { id, server, tool, input }) => {
    const { url, http_headers } = configs.get(about.threadId)?.[`mcp_servers.${server}`] ?? {}
    const item = { id, type: 'mcpToolCall', server, tool, arguments: input, status: 'inProgress', result: null, error: null }
    send({ method: 'item/started', params: { ...about, item } })
    const response = await fetch(url, {
      method: 'POST', headers: { ...http_headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: input } }),
    })
    const body = await response.text()
    const { result } = JSON.parse(body.startsWith('{') ? body : body.split('\n').find(line => line.startsWith('data: ')).slice('data: '.length))
    note({ kind: 'tool', session: about.threadId, tool, isError: result.isError === true, text: result.content[0]?.text })
    send({ method: 'item/completed', params: { ...about, item: { ...item, status: result.isError ? 'failed' : 'completed', result } } })
  }
  const turn = async (thread, id, params) => {
    const text = params.input.filter(({ type }) => type === 'text').map(part => part.text).join('\n')
    note({
      kind: 'message', home, session: thread, model: params.model, sandbox: params.sandboxPolicy?.type, effort: params.effort, text,
      images: params.input.filter(({ type }) => type !== 'text').length,
    })
    const file = fileOf(thread, 'sessions')
    record(file, { timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'user_message', message: text } })
    const about = { threadId: thread, turnId: id }
    send({ method: 'turn/started', params: { threadId: thread, turn: { id, status: 'inProgress', items: [] } } })
    for (const call of callsIn(text)) await callTool(about, call)
    const { parts, isSlow, failure, failureCode } = answerTo(text)
    const stop = new AbortController()
    threads.set(thread, { id, stop })
    const item = `msg_${randomUUID()}`
    const said = []
    if (failure === undefined) send({ method: 'item/started', params: { ...about, item: { id: item, type: 'agentMessage', text: '' } } })
    for (const part of parts) {
      if (isSlow) await delay(countMs, undefined, { signal: stop.signal }).catch(() => {})
      if (stop.signal.aborted) break
      said.push(part)
      send({ method: 'item/agentMessage/delta', params: { ...about, itemId: item, delta: part } })
    }
    if (failure === undefined) send({ method: 'item/completed', params: { ...about, item: { id: item, type: 'agentMessage', text: said.join('') } } })
    record(file, { timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'agent_message', message: said.join('') } })
    if (text === '请规划照片整理步骤') {
      const plan = { type: 'plan', id: randomUUID(), text: '## 文件整理计划\n\n1. 按月份整理照片\n2. 保留原始文件' }
      send({ method: 'item/started', params: { ...about, item: { ...plan, text: '' } } })
      send({ method: 'item/completed', params: { ...about, item: plan } })
    }
    const tokens = count => ({ input_tokens: 10 * count, cached_input_tokens: 0, output_tokens: 5 * count, total_tokens: 15 * count })
    const callsBefore = readFileSync(file, 'utf8').split('"token_count"').length - 1
    record(file, { timestamp: new Date().toISOString(), type: 'turn_context', payload: { model: 'gpt-5.5', turn_id: id } })
    record(file, {
      timestamp: new Date().toISOString(), type: 'event_msg',
      payload: { type: 'token_count', info: { total_token_usage: tokens(callsBefore + 1), last_token_usage: tokens(1) } },
    })
    threads.set(thread, undefined)
    const outcome = stop.signal.aborted ? 'interrupted' : 'completed'
    const status = failure === undefined ? outcome : 'failed'
    send({ method: 'turn/completed', params: { threadId: thread, turn: { id, status, items: [], error: failure === undefined ? null : { message: failure, codexErrorInfo: failureCode ?? null } } } })
  }
  const isSlow = existsSync(join(home, 'slow'))
  const methods = {
    initialize: () => ({ result: { userAgent: 'stand-in/0.177.4', codexHome: home, platformFamily: 'unix', platformOs: 'macos' } }),
    'model/list': () => ({ result: { data: [model], nextCursor: null } }),
    'collaborationMode/list': () => ({ result: { data: [{ name: 'Default', mode: 'default' }, { name: 'Plan', mode: 'plan' }] } }),
    'skills/list': () => ({ result: { data: [] } }),
    'config/read': () => ({ result: { config: {} } }),
    getUserSavedConfig: () => ({ result: { config: {} } }),
    'thread/list': () => ({ result: { data: [], nextCursor: null } }),
    'thread/loaded/list': () => ({ result: { data: [...threads.keys()] } }),
    'thread/backgroundTerminals/list': () => ({ result: { data: [] } }),
    'thread/start': (params) => {
      // As Codex names a thread: a UUID of version 7, which starts with the time.
      const time = Date.now().toString(16).padStart(12, '0')
      const id = `${time.slice(0, 8)}-${time.slice(8)}-7${randomUUID().slice(15)}`
      const at = new Date().toISOString()
      const day = at.slice(0, 10).replaceAll('-', '/')
      threads.set(id, undefined)
      configs.set(id, params.config)
      record(join(home, 'sessions', day, `rollout-${at.slice(0, 19).replaceAll(':', '-')}-${id}.jsonl`), {
        timestamp: at, type: 'session_meta', payload: { id, timestamp: at, cwd: process.cwd(), originator: 'stand-in', cli_version: '0.177.4', source: 'vscode' },
      })
      return { result: opened(id, params) }
    },
    'thread/resume': (params) => {
      const { threadId } = params
      if (fileOf(threadId, 'sessions') === undefined) return failed(`no rollout found for thread id ${threadId}`)
      threads.set(threadId, undefined)
      configs.set(threadId, params.config)
      return { result: opened(threadId, params) }
    },
    'thread/read': ({ threadId }) => (fileOf(threadId, 'sessions') ? { result: { thread: threadOf(threadId) } } : failed(`thread not found: ${threadId}`)),
    'turn/start': (params) => {
      const id = randomUUID()
      setImmediate(() => { void turn(params.threadId, id, params) })
      return { result: { turn: { id, status: 'inProgress', items: [], error: null } } }
    },
    'turn/interrupt': ({ threadId }) => {
      threads.get(threadId)?.stop.abort()
      return { result: {} }
    },
    ...Object.fromEntries([['thread/archive', 'sessions', 'archived_sessions'], ['thread/unarchive', 'archived_sessions', 'sessions']].map(([method, from, to]) => [
      method, ({ threadId }) => {
        const file = fileOf(threadId, from)
        note({ kind: method, home, session: threadId, isFound: file !== undefined })
        if (file === undefined) return failed(`no rollout found for thread id ${threadId}`)
        // Codex puts it back in the folder of the day its name tells.
        const day = to === 'sessions' ? basename(file).slice('rollout-'.length, 'rollout-2026-01-01'.length).replaceAll('-', '/') : ''
        mkdirSync(join(home, to, day), { recursive: true })
        renameSync(file, join(home, to, day, basename(file)))
        return { result: {} }
      },
    ])),
  }
  createInterface({ input: process.stdin }).on('line', async (line) => {
    const { id, method, params = {} } = JSON.parse(line)
    if (id === undefined || method === undefined) return
    if (isSlow && method === 'thread/start') await delay(slowMs)
    const answer = methods[method]?.(params) ?? { error: { code: -32601, message: `method not found: ${method}` } }
    if (methods[method] === undefined) note({ kind: 'unknown-method', method })
    send({ id, ...answer })
    if (method === 'thread/start') send({ method: 'thread/started', params: { thread: answer.result.thread } })
  }).on('close', () => process.exit(0))
}

if (name === 'reclaude') {
  // It goes by the organization it is named alone, and gives Claude Code the folder of that one.
  const folderOf = organization => join(homedir(), '.rec', 'claude', 'accounts', `org-${organization}`, 'config')
  const [option, code, word, ...rest] = args
  // Nothing else is to be asked of it.
  if (option !== '--org' || word !== 'cli') refuse()
  process.env.CLAUDE_CONFIG_DIR = folderOf(code)
  args = rest
}
if (name === 'codex') codex()
else claude()

/** Standalone fixture copied into a private bin directory, including by the two-installation trials. */
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { createInterface } from 'node:readline'

const drawing = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const home = process.env.HOME
const path = import.meta.filename + '.json'
const config = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
const family = config.family ?? basename(import.meta.filename)
const claude = family === 'claude'
if (!home || (config.home ? home !== config.home : !existsSync(join(home, 'fixture')))) process.exit(2)
if (!claude && family !== 'codex') process.exit(2)
const args = process.argv.slice(2)
const model = config.model ?? 'fixture'
const note = (file, value) => appendFileSync(join(home, file), value + '\n', { mode: 0o600 })
const record = event => {
  if (config.trace) note('cli.jsonl', JSON.stringify({ pid: process.pid, family, ...event }))
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const write = packet => process.stdout.write(JSON.stringify(packet) + '\n')
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
let session = randomUUID()
let current
let background = false
let requestId = 123456
const pending = new Map()
const send = packet => write({ session_id: session, parent_tool_use_id: null, uuid: randomUUID(), ...packet })
const notify = (method, params) => write({ method, params: { threadId: session, ...params } })
const turn = (id, status, error = null) => ({ turn: { id, status, items: [], error } })

const values = Object.fromEntries(['HOME', 'PATH', 'PASEO_HOME', 'PASEO_AGENT_ID', 'PASEO_WORKSPACE_ID',
  'PASEO_AGENT_CWD', 'OA_FIXTURE'].filter(key => key in process.env).map(key => [key, process.env[key]]))
record({ type: 'launch', args, cwd: process.cwd(), environment: Object.keys(process.env).sort(), values })
if (args.includes('--version')) {
  console.log(claude ? '2.1.354 (Claude Code)' : 'codex-cli 0.177.4')
  process.exit(0)
}
if (!claude && !args.includes('app-server')) process.exit(1)

// Store the actual bytes alongside the unmodified incoming packet. Never follow a path out of the fixture.
function attachments(content) {
  const files = []
  const collect = (name, bytes) => files.push({ name, bytes: bytes.toString('base64') })
  for (const item of Array.isArray(content) ? content : [{ text: content }]) {
    if (item.source?.type === 'base64') collect(item.source.media_type, Buffer.from(item.source.data, 'base64'))
    if (item.type === 'image' && item.url?.startsWith('data:')) {
      const [prefix, body] = item.url.split(',')
      collect(prefix, Buffer.from(body, 'base64'))
    }
    if (!config.filesRoot) continue
    const root = realpathSync(config.filesRoot)
    const paths = item.type === 'localImage' ? [item.path] : Array.from(
      String(item.text ?? '').matchAll(/^Path: (.+)$/gmu), match => match[1])
    for (const file of paths) {
      if (!file.startsWith(root + sep) || !existsSync(file)) continue
      const real = realpathSync(file)
      if (real.startsWith(root + sep) && statSync(real).isFile()) collect(file, readFileSync(real))
    }
  }
  return files
}

function message(block, id = randomUUID()) {
  return { id, type: 'message', role: 'assistant', model, stop_reason: 'end_turn', content: [block], usage }
}

function finish(run, failure, interrupted = false) {
  if (current !== run) return
  current = undefined
  for (const [key, waiting] of pending) {
    if (waiting.run !== run) continue
    pending.delete(key)
    waiting.reply.resolve({})
  }
  if (claude) {
    send({ type: 'result', subtype: failure ? 'error_during_execution' : 'success', is_error: !!failure,
      duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage, modelUsage: {}, permission_denials: [],
      ...(failure ? { errors: [failure] } : { result: run.text }) })
  } else {
    const status = interrupted ? 'interrupted' : failure ? 'failed' : 'completed'
    notify('turn/completed', turn(run.id, status, failure ? { message: failure } : null))
  }
}

function codexItem(run, item, started = false) {
  notify(started ? 'item/started' : 'item/completed', { turnId: run.id, itemId: item.id, item })
}

async function speak(run, chunks, ms, count) {
  const id = randomUUID()
  const stream = event => send({ type: 'stream_event', event })
  if (claude) {
    stream({ type: 'message_start', message: { ...message(null, id), content: [], stop_reason: null } })
    stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  } else codexItem(run, { type: 'agentMessage', id, text: '' }, true)
  let text = ''
  for (const [index, delta] of chunks.entries()) {
    if (run !== current) return
    if (claude) stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: delta } })
    else notify('item/agentMessage/delta', { turnId: run.id, itemId: id, delta })
    text += delta
    if (count) note('sent', index + 1)
    const pacing = count && config.countPacing
    if (pacing && index >= 4) {
      const resumed = existsSync(join(home, 'accelerate'))
      await delay(resumed ? pacing.resumedMs : pacing.pendingMs)
    } else if (ms) await delay(ms)
  }
  if (run !== current) return
  if (claude) {
    stream({ type: 'content_block_stop', index: 0 })
    stream({ type: 'message_stop' })
    send({ type: 'assistant', message: message({ type: 'text', text }, id) })
  } else codexItem(run, { type: 'agentMessage', id, text })
  run.text += text
}

function ask(run, step) {
  const id = claude ? randomUUID() : ++requestId
  const tool = step.name ?? 'Bash'
  const input = step.input ?? { command: 'echo fixture' }
  const reply = Promise.withResolvers()
  const itemId = randomUUID()
  pending.set(id, { run, reply, step, itemId })
  if (claude) {
    write({ type: 'control_request', request_id: id, request: {
      subtype: 'can_use_tool', tool_name: tool, input, tool_use_id: randomUUID(), ...step.extra,
    } })
  } else {
    const method = step.method ?? 'item/commandExecution/requestApproval'
    if (step.item) codexItem(run, { ...step.item, id: itemId, status: 'inProgress' }, true)
    write({ id, method, params: { threadId: session, turnId: run.id, itemId, cwd: run.cwd, ...input } })
  }
  return reply.promise
}

function answer(id, result) {
  const request = pending.get(id)
  if (!request) return
  const { step, run, itemId } = request
  if (step.method === 'item/tool/requestUserInput' && (!result?.answers || Array.isArray(result.answers) ||
      typeof result.answers !== 'object' || Object.entries(result.answers).some(([key, response]) =>
        !step.input.questions.some(q => q.id === key) || !Array.isArray(response?.answers) ||
        !response.answers.every(value => typeof value === 'string')))) {
    throw new Error('Invalid question response')
  }
  if (step.name === 'AskUserQuestion' && result?.behavior === 'allow' && !result.updatedInput?.answers) {
    throw new Error('Missing question answers')
  }
  if (!claude && step.item) {
    const allowed = ['accept', 'acceptForSession'].includes(result?.decision)
    codexItem(run, { ...step.item, id: itemId, status: allowed ? 'completed' : 'declined' })
  }
  pending.delete(id)
  if (!claude && !config.trace) note('received', JSON.stringify({ method: 'decision', decision: result?.decision }))
  request.reply.resolve(result)
}

/** Scripts use native tool blocks and thread items, so unsupported details cannot be invented by the fixture. */
async function play(run, steps) {
  for (const step of steps) {
    if (run !== current) return
    switch (step.type) {
      case 'text': await speak(run, step.chunks ?? [step.text], step.ms, step.count); break
      case 'thinking':
        if (claude) send({ type: 'assistant', message: message({ type: 'thinking', thinking: step.text, signature: 'fixture' }) })
        else codexItem(run, { id: randomUUID(), type: 'reasoning', summary: [step.text], content: [] })
        break
      case 'tool': {
        const id = randomUUID()
        if (claude) {
          send({ type: 'assistant', message: message({ type: 'tool_use', id, name: step.name, input: step.input }) })
          const task = step.name === 'Agent' ? { task_id: randomUUID(), tool_use_id: id } : null
          if (task) send({ type: 'system', subtype: 'task_started', ...task, task_type: 'local_agent',
            is_backgrounded: false, ...step.input })
          if (step.ms) await delay(step.ms)
          if (current !== run || step.running) break
          if (task) {
            const status = step.failed ? 'failed' : 'completed'
            send({ type: 'system', subtype: 'task_updated', task_id: task.task_id, patch: { status } })
            send({ type: 'system', subtype: 'task_notification', ...task, status, summary: step.output })
          }
          send({ type: 'user', message: { role: 'user', content: [
            { type: 'tool_result', tool_use_id: id, content: step.output, is_error: !!step.failed },
          ] }, tool_use_result: step.result })
        } else {
          codexItem(run, { ...step.item, ...step.start, id, status: 'inProgress' }, true)
          if (step.ms) await delay(step.ms)
          if (current !== run || step.running) break
          codexItem(run, { id, status: step.failed ? 'failed' : 'completed', ...step.item })
        }
        break
      }
      case 'draw': {
        if (claude || !/^[a-zA-Z0-9_-]+$/u.test(session)) throw new Error('Invalid drawing session')
        // Both native image forms: bytes alone, or bytes and a file already written by the provider.
        const folder = join(home, '.codex/generated_images', session)
        const savedPath = join(folder, 'drawing.png')
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        writeFileSync(savedPath, Buffer.from(drawing, 'base64'), { mode: 0o600 })
        for (const saved of [{}, { savedPath }]) {
          codexItem(run, { id: randomUUID(), type: 'imageGeneration', status: 'completed', result: drawing, ...saved })
        }
        break
      }
      case 'compact':
        if (claude && step.running) send({ type: 'system', subtype: 'status', status: 'compacting' })
        else if (claude) send({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 42000 } })
        else {
          const item = { id: randomUUID(), type: 'contextCompaction' }
          codexItem(run, item, true)
          if (!step.running) codexItem(run, item)
        }
        break
      case 'ask': {
        const result = await ask(run, step)
        if (step.echo) await speak(run, ['answered ' + result.behavior])
        break
      }
      case 'parallel': await Promise.all(step.requests.map(request => ask(run, request))); break
      case 'wait': await delay(step.ms); break
      case 'hold': {
        const deadline = Date.now() + (step.timeout ?? 30000)
        while (run === current && !existsSync(join(home, 'reply'))) {
          if (Date.now() > deadline) return finish(run, 'Fixture release timed out')
          await delay(50)
        }
        break
      }
      case 'fail': return finish(run, step.message)
      case 'drop': process.exit(1); break
      case 'wire':
        if (claude) send(step.packet)
        else notify(step.method, { turnId: run.id, ...step.params })
        break
      default: throw new Error('Unknown fixture step')
    }
  }
}

function script(content) {
  const text = typeof content === 'string' ? content : content.filter(block => block.type === 'text').map(block => block.text).join('')
  const selected = config.turns?.find(turn => turn.prompt === text)
  if (selected) return selected
  if (config.fallback) return config.fallback
  if (text === 'ask') return { steps: [{ type: 'ask' }] }
  if (text === 'hold') return { steps: [{ type: 'hold' }] }
  const steps = !claude && text === 'draw' ? [{ type: 'draw' }] : []
  return { steps: [...steps, { type: 'text', text: 'fixture answer' }] }
}

async function start(content, id, cwd) {
  const { ackMs, reject, steps } = script(content)
  const run = { id: randomUUID(), text: '', cwd }
  current = run
  if (ackMs) await delay(ackMs)
  if (current !== run) return
  if (reject) {
    if (claude) return finish(run, reject)
    current = undefined
    return write({ id, error: { code: -32000, message: reject } })
  }
  if (claude) {
    send({ type: 'system', subtype: 'init', cwd: process.cwd(), model, permissionMode: 'default', tools: [],
      mcp_servers: [], slash_commands: [], agents: [], skills: [], plugins: [] })
  } else {
    background = content.some(item => item.text === 'background')
    write({ id, result: turn(run.id, 'inProgress') })
    notify('turn/started', turn(run.id, 'inProgress'))
  }
  await play(run, steps)
  finish(run)
}

function interrupt() {
  const run = current
  if (!run) return
  finish(run, claude ? 'Interrupted' : undefined, true)
}

function claudeInput(input) {
  if (input.type === 'control_request') {
    if (input.request.subtype === 'interrupt') interrupt()
    const response = input.request.subtype === 'initialize'
      ? { mcp_servers_applied: true, commands: [], agents: [], output_style: 'default', available_output_styles: [], models: [], account: {} }
      : {}
    write({ type: 'control_response', response: { subtype: 'success', request_id: input.request_id, response } })
  }
  if (input.type === 'control_response') answer(input.response.request_id, input.response.response)
  if (input.type === 'user') {
    if (config.countReceipts) note('received', process.pid)
    void start(input.message.content)
  }
}

async function codexInput({ id, method, params, result }) {
  if (id === undefined) return
  if (!method) return answer(id, result)
  const respond = result => write({ id, result })
  if (!config.trace && ['turn/start', 'turn/interrupt', 'thread/start'].includes(method)) {
    note('received', JSON.stringify({ method, input: params.input, cwd: params.cwd, model: params.model,
      approvalPolicy: params.approvalPolicy, sandbox: params.sandbox,
      isolated: !process.env.OA_PARENT_SENTINEL && !process.env.OPENAI_API_KEY }))
  }
  switch (method) {
    case 'initialize':
      if (existsSync(join(home, 'hold-initialize'))) {
        note('starting', session)
        while (existsSync(join(home, 'hold-initialize'))) await delay(20)
      }
      if (existsSync(join(home, 'reject-initialize'))) {
        return write({ id, error: { code: -32000, message: '无法创建这段对话' } })
      }
      return respond({ userAgent: 'fixture', codexHome: home, platformFamily: 'unix', platformOs: 'macos' })
    case 'model/list': return respond({ data: [{ id: model, model, isDefault: true, defaultReasoningEffort: 'medium',
      supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: '' }], inputModalities: ['text', 'image'] }], nextCursor: null })
    case 'config/read': return respond({ config: {} })
    case 'thread/list': case 'collaborationMode/list': return respond({ data: [] })
    case 'thread/backgroundTerminals/list':
      return respond({ data: background ? [{ processId: 'task-1', command: 'sleep 60' }] : [], nextCursor: null })
    case 'thread/read': return respond({ thread: { id: params.threadId, modelProvider: 'openai', turns: [] } })
    case 'thread/unarchive':
      if (existsSync(join(home, 'reject-unarchive'))) {
        return write({ id, error: { code: -32000, message: 'native restore refused' } })
      }
      return respond({})
    case 'thread/resume':
      session = params.threadId
      note('resume', session)
      return respond({ thread: { id: session, turns: [] }, model, approvalPolicy: 'on-request' })
    case 'thread/start': {
      if (existsSync(join(home, 'hold-thread'))) {
        note('starting', session)
        while (existsSync(join(home, 'hold-thread'))) await delay(20)
      }
      return respond({ thread: { id: session }, model, approvalPolicy: 'on-request' })
    }
    case 'turn/start': return void start(params.input, id, params.cwd)
    case 'turn/steer': {
      const { reject, ackMs } = script(params.input)
      const turnId = current?.id
      const reply = () => reject ? write({ id, error: { code: -32000, message: reject } }) : respond({ turnId })
      return ackMs ? setTimeout(reply, ackMs) : reply()
    }
    case 'turn/interrupt': respond({}); return interrupt()
    default: return respond({})
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  const packet = JSON.parse(line)
  process.emit('fixture:request', packet)
  if (config.trace) record({ type: 'input', packet, attachments: attachments(packet.message?.content ?? packet.params?.input ?? []) })
  if (claude) claudeInput(packet)
  else codexInput(packet)
}

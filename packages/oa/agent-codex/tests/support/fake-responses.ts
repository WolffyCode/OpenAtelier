/**
 * A scripted OpenAI Responses endpoint on 127.0.0.1 for the real `codex` command. The newest user message picks the
 * script: `SAY <word>` thinks, then streams the word; `RUN <command>` asks to run the command outside the sandbox, and
 * `EXEC <command>` runs it in the sandbox, `BG <command>` leaves it running in a terminal outside the sandbox;
 * `PATCH <file> <file>` changes one existing file and adds another; `LONGPATCH <file> <file>` does with a file too long to
 * be shown whole;
 * `SEARCH <query>` searches the web; `ASK` asks one question; `COUNT [lines]` streams slowly, 400 lines unless told;
 * `PLAN` proposes a plan; `RECALL` answers with the word of the first `SAY`; `MCP <namespace> <tool> [arguments] [times]`
 * finds the tool with Codex's tool search, then calls it with the arguments (JSON without spaces), once after another
 * as many times as given; `MCPTWO <namespace> <tool> [arguments]` calls it twice in one answer; `ECHO` answers with the
 * whole newest user message; `TODO` updates the plan with two steps; `FAIL 401`, `FAIL 429`, `FAIL 500` answer with
 * that status and OpenAI's error body, `FAIL timeout` starts the answer and sends nothing more, `FAIL drop` closes the
 * connection, `FAIL cut` closes it in the middle of the answer; `GOAL <text>` has Codex set itself that goal, then counts
 * slowly. A turn Codex starts for its goal is answered with `ok`, slowly. After a tool call it reports what the tool gave
 * back. It costs nothing and reaches nothing outside this machine.
 */
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'

/** What a request carried, as far as the run checks it. */
export interface SeenRequest {
  readonly model: string
  /** The key it was sent with, when it is one of the endpoint's. */
  readonly key: string | undefined
  /** The reasoning effort asked for, if any. */
  readonly effort: string | undefined
  /** Images in the newest user message. */
  readonly images: number
  readonly prompt: string
  /** Every user message it carried, the oldest first. */
  readonly users: readonly string[]
  /** The names of the tools the model was offered. */
  readonly tools: readonly string[]
  /** The sandbox Codex tells the model it works in. */
  readonly sandbox: string | undefined
}

type Item = Readonly<Record<string, unknown>>

const countDelayMs = 150
const countLines = 400
/** Lines of `new file` that pass the 12000 characters of a diff the daemon keeps. */
const longPatchLines = 2000
const goalDelayMs = 60
/** Long enough to change the mode meanwhile, short enough to wait for the end. */
const goalSetLines = 60

/** @param item An input item.
 * @returns Its text, from every text part it has.
 */
function textOf(item: Item): string {
  const content = Array.isArray(item.content) ? item.content as Item[] : []
  return content.map(part => (typeof part.text === 'string' ? part.text : '')).join('')
}

/** @param output A tool's output: text, or parts of it as Codex gives an MCP tool's result.
 * @returns Its text.
 */
function outputText(output: unknown): string {
  if (!Array.isArray(output)) return String(output)
  return (output as Item[]).map(part => (typeof part.text === 'string' ? part.text : '')).join(' ')
}

const cutAfterMs = 300

/** One scripted answer, as Responses events. */
class Reply {
  private readonly events: Item[] = []
  private serial = 0

  /** @param id The response id. */
  constructor(private readonly id: string) {
    this.events.push({ type: 'response.created', response: { id } })
  }

  thought(text: string): this {
    const id = `rs_${this.id}_${this.serial++}`
    this.events.push(
      { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id, summary: [] } },
      { type: 'response.reasoning_summary_part.added', item_id: id, output_index: 0, summary_index: 0, part: { type: 'summary_text', text: '' } },
      { type: 'response.reasoning_summary_text.delta', item_id: id, output_index: 0, summary_index: 0, delta: text },
      { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id, summary: [{ type: 'summary_text', text }] } },
    )
    return this
  }

  say(...parts: string[]): this {
    const id = `msg_${this.id}_${this.serial++}`
    this.events.push({ type: 'response.output_item.added', output_index: 1, item: { type: 'message', id, role: 'assistant', content: [] } })
    for (const delta of parts) this.events.push({ type: 'response.output_text.delta', item_id: id, output_index: 1, content_index: 0, delta })
    const text = parts.join('')
    this.events.push({ type: 'response.output_item.done', output_index: 1, item: { type: 'message', id, role: 'assistant', content: [{ type: 'output_text', text }] } })
    return this
  }

  item(item: Item): this {
    this.events.push({ type: 'response.output_item.done', output_index: 0, item })
    return this
  }

  /** Starts a message and closes the connection in the middle of it.
   * @param response Where the events go.
   * @param text The part that still arrives.
   */
  cut(response: ServerResponse, text: string): void {
    const id = `msg_${this.id}_${this.serial++}`
    this.events.push(
      { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id, role: 'assistant', content: [] } },
      { type: 'response.output_text.delta', item_id: id, output_index: 0, content_index: 0, delta: text },
    )
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const sent = this.events.map(event => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`).join('')
    // Closed at once, the connection may be reset before Codex has read what came.
    response.write(sent, () => { setTimeout(() => { response.socket?.destroy() }, cutAfterMs) })
  }

  /** @param response Where the events go. */
  async send(response: ServerResponse, delayMs = 0): Promise<void> {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const completed = { type: 'response.completed', response: { id: this.id, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }
    for (const event of [...this.events, completed]) {
      if (response.destroyed) return
      response.write(`event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
      if (delayMs > 0) await new Promise(resolve => setTimeout(resolve, delayMs))
    }
    response.end()
  }
}

/** @param patch Text after `PATCH`: the existing file, then the new one.
 * @param lines How many lines the new one gets.
 * @returns An apply_patch call that changes the first and adds the second.
 */
function patchOf(patch: string, lines = 1): string {
  const [changed = '', added = ''] = patch.trim().split(/\s+/)
  return [
    '*** Begin Patch', `*** Update File: ${changed}`, '@@', '-before', '+after', `*** Add File: ${added}`, ...Array.from({ length: lines }, () => '+new file'), '*** End Patch', '',
  ].join('\n')
}

/** @param input The request's input items.
 * @param id The response id.
 * @returns The scripted answer to the newest user message, or to the tool output after it.
 */
function replyTo(input: readonly Item[], id: string): { reply: Reply; delayMs: number } {
  const reply = new Reply(id)
  const users = input.filter(item => item.type === 'message' && item.role === 'user').map(textOf)
  // A Session going on from another gets the conversation so far ahead of its first message.
  const prompt = (users.at(-1) ?? '').replace(/^<chat-history-summary>[\s\S]*<\/chat-history-summary>/u, '')
  // Codex may put more after a tool's output, such as what a terminal left running printed since.
  const asked = input.findLastIndex(item => item.type === 'message' && item.role === 'user')
  const outputs = input.slice(asked + 1).filter(item => item.type === 'function_call_output' || item.type === 'custom_tool_call_output')
  const output = outputs.at(-1)
  const [command = '', ...rest] = prompt.trim().split(/\s+/u)
  const argument = rest.join(' ')
  const [namespace = '', tool = '', toolArguments = '{}', times = '1'] = rest
  const mcpCall = (serial: number) => ({
    type: 'function_call', id: `fc_${id}_${serial}`, call_id: `call_${id}_${serial}`, name: tool, namespace, arguments: toolArguments,
  })
  if (command === 'MCP' && output && outputs.length < Number(times)) {
    return { reply: reply.item(mcpCall(outputs.length)), delayMs: 0 }
  }
  if (command === 'GOAL' && output) {
    return { reply: reply.say(...Array.from({ length: goalSetLines }, (_, index) => `${index + 1}\n`)), delayMs: countDelayMs }
  }
  if (output) {
    return { reply: reply.say(`tool said: ${outputText(output.output)}`), delayMs: 0 }
  }
  const found = input.slice(asked + 1).findLast(item => item.type === 'tool_search_output')
  // Codex goes on with its goal the moment a turn is over, so an answer at once would be asked for hundreds of times a second.
  if (prompt.includes('<codex_internal_context source="goal">')) {
    return { reply: reply.say('ok'), delayMs: goalDelayMs }
  }
  switch (command) {
    case 'SAY': {
      // Codex appends a tag for each image to the text, after the word.
      const [word = ''] = argument.split(/[\s<]/u)
      return { reply: reply.thought('Thinking about the word').say(word.slice(0, 2), word.slice(2)), delayMs: 0 }
    }
    case 'RUN':
      return { reply: reply.item({
        type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: 'exec_command',
        arguments: JSON.stringify({ cmd: argument, sandbox_permissions: 'require_escalated', justification: 'Run it outside the sandbox?' }),
      }), delayMs: 0 }
    case 'EXEC':
      return { reply: reply.item({ type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: 'exec_command', arguments: JSON.stringify({ cmd: argument }) }), delayMs: 0 }
    case 'BG':
      return { reply: reply.item({
        type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: 'exec_command',
        arguments: JSON.stringify({
          cmd: argument, tty: true, yield_time_ms: 500, sandbox_permissions: 'require_escalated', justification: 'Keep it running?',
        }),
      }), delayMs: 0 }
    case 'PATCH':
    case 'LONGPATCH': {
      const input = patchOf(argument, command === 'PATCH' ? 1 : longPatchLines)
      return { reply: reply.item({ type: 'custom_tool_call', id: `ct_${id}`, call_id: `call_${id}`, name: 'apply_patch', input }), delayMs: 0 }
    }
    case 'SEARCH':
      return { reply: reply.item({ type: 'web_search_call', id: `ws_${id}`, status: 'completed', action: { type: 'search', query: argument } }).say('searched'), delayMs: 0 }
    case 'ASK':
      return { reply: reply.item({
        type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: 'request_user_input',
        arguments: JSON.stringify({ questions: [{ id: 'colour', header: 'Colour', question: 'Pick a colour', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'cool' }] }] }),
      }), delayMs: 0 }
    case 'COUNT': {
      const lines = Number(argument) || countLines
      return { reply: reply.say(...Array.from({ length: lines }, (_, index) => `${index + 1}\n`)), delayMs: countDelayMs }
    }
    case 'GOAL':
      if (!found) {
        const search = { type: 'tool_search_call', id: `ts_${id}`, call_id: `call_${id}`, execution: 'client', status: 'completed', arguments: { query: 'create_goal' } }
        return { reply: reply.item(search), delayMs: 0 }
      }
      return { reply: reply.item({ type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: 'create_goal', namespace: 'goals', arguments: JSON.stringify({ objective: argument }) }), delayMs: 0 }
    case 'PLAN':
      return { reply: reply.say('<proposed_plan>\n1. Write the file\n</proposed_plan>'), delayMs: 0 }
    case 'MCP':
    case 'MCPTWO': {
      if (!found) {
        const search = { type: 'tool_search_call', id: `ts_${id}`, call_id: `call_${id}`, execution: 'client', status: 'completed', arguments: { query: tool } }
        return { reply: reply.item(search), delayMs: 0 }
      }
      // Two calls of the same tool in one answer, run side by side.
      return { reply: command === 'MCPTWO' ? reply.item(mcpCall(0)).item(mcpCall(1)) : reply.item(mcpCall(0)), delayMs: 0 }
    }
    case 'ECHO':
      return { reply: reply.say(prompt), delayMs: 0 }
    case 'TODO': {
      const plan = { plan: [{ step: 'Alpha', status: 'completed' }, { step: 'Beta', status: 'pending' }] }
      return { reply: reply.item({ type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: 'update_plan', arguments: JSON.stringify(plan) }), delayMs: 0 }
    }
    case 'RECALL': {
      const first = users.find(text => text.startsWith('SAY ')) ?? 'SAY nothing'
      return { reply: reply.say(first.slice('SAY '.length)), delayMs: 0 }
    }
    default:
      return { reply: reply.say('ok'), delayMs: 0 }
  }
}

/** Statuses the endpoint answers with, and OpenAI's error body for each. */
const failures: Readonly<Record<string, { status: number; error: Item }>> = {
  401: { status: 401, error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } },
  429: { status: 429, error: { message: 'Rate limit reached for requests', type: 'requests', code: 'rate_limit_exceeded' } },
  keyless: { status: 401, error: { message: 'Missing bearer or basic authentication in header', type: 'invalid_request_error', code: null } },
  500: { status: 500, error: { message: 'The server had an error while processing your request', type: 'server_error' } },
}

/** @param response Where the failure goes.
 * @param failure What fails: a status, `timeout` or `drop`.
 */
function fail(response: ServerResponse, failure: string): void {
  const answer = failures[failure]
  if (answer !== undefined) {
    response.writeHead(answer.status, { 'content-type': 'application/json', ...answer.status === 429 ? { 'retry-after': '1' } : {} })
    response.end(JSON.stringify({ error: answer.error }))
    return
  }
  if (failure === 'drop') {
    response.socket?.destroy()
    return
  }
  // `timeout`: the answer starts and nothing more comes until Codex gives up or the endpoint closes.
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write(`event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { id: 'stalled' } })}\n\n`)
}

/** @param keys The keys the endpoint takes as a bearer token. Without any it refuses every request as one without a key.
 * @returns The endpoint's port, what it was asked, and how to close it.
 */
export async function fakeResponses(keys: readonly string[]) {
  const seen: SeenRequest[] = []
  let serial = 0
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => { body += chunk.toString() }).on('end', () => {
      if (!request.url?.endsWith('/responses')) {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end('{"data":[],"models":[]}')
        return
      }
      const { authorization } = request.headers
      if (authorization === undefined) {
        fail(response, 'keyless')
        return
      }
      const key = keys.find(candidate => authorization === `Bearer ${candidate}`)
      if (key === undefined) {
        fail(response, '401')
        return
      }
      // Codex on the user's own account first tries a web socket, a request without a body.
      if (body === '') {
        response.writeHead(426)
        response.end()
        return
      }
      const data = JSON.parse(body) as { model: string; input: Item[]; reasoning?: { effort?: string }; tools?: Item[] }
      const tools = (data.tools ?? []).map(tool => String(tool.name ?? tool.type))
      const users = data.input.filter(item => item.type === 'message' && item.role === 'user').map(textOf)
      const newest = data.input.findLast(item => item.type === 'message' && item.role === 'user')
      const parts = Array.isArray(newest?.content) ? newest.content as Item[] : []
      const images = parts.filter(part => part.type === 'input_image').length
      const told = data.input.filter(item => item.role === 'developer').map(textOf).join('\n')
      const sandbox = [...told.matchAll(/`sandbox_mode` is `([\w-]+)`/gu)].at(-1)?.[1]
      seen.push({ model: data.model, key, effort: data.reasoning?.effort, images, prompt: users.at(-1) ?? '', users, tools, sandbox })
      const failure = /^FAIL (\w+)/u.exec(users.at(-1) ?? '')?.[1]
      if (failure === 'cut') {
        new Reply(String(++serial)).cut(response, 'The first half')
        return
      }
      if (failure !== undefined) {
        fail(response, failure)
        return
      }
      const { reply, delayMs } = replyTo(data.input, String(++serial))
      void reply.send(response, delayMs)
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    port, seen,
    close: async () => {
      server.closeAllConnections()
      server.close()
      await once(server, 'close')
    },
  }
}

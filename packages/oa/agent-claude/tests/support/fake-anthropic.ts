/**
 * A scripted Anthropic Messages endpoint on 127.0.0.1 for the real `claude` command, and the command shut off from
 * everything but that port. The newest user message picks the script: `FAIL 401`, `FAIL 429`, `FAIL 500` answer with that
 * status and Anthropic's error body, `FAIL timeout` never answers, `FAIL drop` closes the connection, `FAIL cut`
 * closes it in the middle of the answer; anything else is answered with `ok`. It costs nothing and reaches nothing outside this machine.
 */
import { once } from 'node:events'
import { chmodSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { join } from 'node:path'

/** Closed at once, the connection may be reset before the command has read what came. */
const cutAfterMs = 300
const sandboxCommand = '/usr/bin/sandbox-exec'

/** What one request carried, as far as a run checks it. */
export interface SeenMessage {
  readonly path: string
  /** Whether it came with the endpoint's key. */
  readonly isKeyed: boolean
  /** The script its newest user message picked: a failure, or `ok`. */
  readonly script: string
}

/** Statuses the endpoint answers with, and Anthropic's error type for each. */
const failures: Readonly<Record<string, { status: number; type: string; message: string }>> = {
  401: { status: 401, type: 'authentication_error', message: 'invalid x-api-key' },
  429: { status: 429, type: 'rate_limit_error', message: 'Number of requests has exceeded your rate limit' },
  500: { status: 500, type: 'api_error', message: 'Internal server error' },
}

type Block = { readonly type?: string; readonly text?: string }
type Message = { readonly role?: string; readonly content?: string | readonly Block[] }

/** @param message A message of the request.
 * @returns The text of its last text block.
 */
function lastText(message: Message): string {
  if (typeof message.content === 'string') return message.content
  return message.content?.findLast(block => block.type === 'text')?.text ?? ''
}

/** @param response Where the answer goes.
 * @param model The model asked for.
 * @param serial Number of the request, for an id of its own.
 * @param isStreamed Whether the request asked for server-sent events.
 * @param isCut Whether the connection closes after the first words.
 */
function answer(response: ServerResponse, model: string, serial: number, isStreamed: boolean, isCut = false): void {
  const usage = { input_tokens: 1, output_tokens: 1 }
  const message = { id: `msg_${String(serial)}`, type: 'message', role: 'assistant', model, stop_sequence: null, usage }
  if (!isStreamed) {
    // Claude Code asks for the whole answer at once when the streamed one was cut off.
    if (isCut) {
      response.socket?.destroy()
      return
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }))
    return
  }
  const events = [
    { type: 'message_start', message: { ...message, content: [], stop_reason: null } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: isCut ? 'The first half' : 'ok' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ]
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  const sent = isCut ? events.slice(0, 3) : events
  const text = sent.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
  response.write(text, () => {
    if (isCut) setTimeout(() => { response.socket?.destroy() }, cutAfterMs)
    else response.end()
  })
}

/** @param key The key the endpoint takes.
 * @returns The endpoint's port, what it was asked, and how to close it.
 */
export async function fakeAnthropic(key: string) {
  const seen: SeenMessage[] = []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => { body += chunk.toString() }).on('end', () => {
      const path = (request.url ?? '').split('?')[0] ?? ''
      if (!path.endsWith('/v1/messages')) {
        response.writeHead(404, { 'content-type': 'application/json' })
        response.end('{"type":"error","error":{"type":"not_found_error","message":"Not found"}}')
        return
      }
      const data = JSON.parse(body) as { model: string; stream?: boolean; messages: readonly Message[] }
      const newest = data.messages.findLast(message => message.role === 'user')
      // A failed turn leaves no reply, so Claude Code sends its message again, a block of its own, ahead of the next one.
      const script = /^FAIL (\w+)/u.exec(newest === undefined ? '' : lastText(newest))?.[1] ?? 'ok'
      const isKeyed = request.headers['x-api-key'] === key || request.headers.authorization === `Bearer ${key}`
      seen.push({ path, isKeyed, script })
      const failure = failures[script]
      if (failure !== undefined) {
        response.writeHead(failure.status, { 'content-type': 'application/json', ...failure.status === 429 ? { 'retry-after': '1' } : {} })
        response.end(JSON.stringify({ type: 'error', error: { type: failure.type, message: failure.message } }))
        return
      }
      // Left unanswered until the command gives up or the endpoint closes.
      if (script === 'timeout') return
      if (script === 'drop') {
        request.socket.destroy()
        return
      }
      answer(response, data.model, seen.length, data.stream === true, script === 'cut')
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

/** @param directory Where the script and its sandbox profile go; it is put first on the daemon's PATH.
 * @param claude The real command.
 * @param port The only port it may connect to.
 */
export function writeOfflineClaude(directory: string, claude: string, port: number): void {
  const profile = join(directory, 'offline.sb')
  writeFileSync(profile, [
    '(version 1)', '(allow default)', '(deny network-outbound)', '(allow network-outbound (remote unix-socket))',
    `(allow network-outbound (remote ip "localhost:${port}"))`, '',
  ].join('\n'))
  const script = join(directory, 'claude')
  writeFileSync(script, `#!/bin/sh\nexec ${sandboxCommand} -f '${profile}' '${claude}' "$@"\n`)
  chmodSync(script, 0o755)
}

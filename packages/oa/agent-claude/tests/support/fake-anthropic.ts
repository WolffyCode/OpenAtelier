/**
 * A scripted Anthropic Messages endpoint on 127.0.0.1 for the real `claude` command, and the command shut off from
 * everything but that port. The newest user message picks the script: `FAIL 401`, `FAIL 429`, `FAIL 500` answer with that
 * status and Anthropic's error body, `FAIL timeout` never answers, `FAIL drop` closes the connection, `FAIL cut`
 * closes it in the middle of the answer; `RUN <command>` has the Bash tool run the command, then answers `ok` to its result; anything
 * else is answered with `ok`. A request without the endpoint's key is refused like
 * `FAIL 401`, for `LATE` after a while. It costs nothing and reaches nothing outside this machine.
 */
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { stopLeftDaemon } from '../../../paseo-runtime/tests/support/left-daemon.ts'
import { claudeEnvironment } from './glm-relay.ts'

/** Closed at once, the connection may be reset before the command has read what came. */
const cutAfterMs = 300
/** Long enough to queue a message meanwhile. */
const lateMs = 4000
const sandboxCommand = '/usr/bin/sandbox-exec'

/** What one request carried, as far as a run checks it. */
export interface SeenMessage {
  readonly path: string
  /** Whether it came with the endpoint's key. */
  readonly isKeyed: boolean
  /** The script its newest user message picked: a failure, or `ok`. */
  readonly script: string
  /** The text of each user message it carried, the oldest first. */
  readonly users: readonly string[]
}

/** Statuses the endpoint answers with, and Anthropic's error type for each. */
const failures: Readonly<Record<string, { status: number; type: string; message: string }>> = {
  401: { status: 401, type: 'authentication_error', message: 'invalid x-api-key' },
  429: { status: 429, type: 'rate_limit_error', message: 'Number of requests has exceeded your rate limit' },
  500: { status: 500, type: 'api_error', message: 'Internal server error' },
}

type Block = { readonly type?: string; readonly text?: string }
/** A call of the Bash tool in place of the words. */
interface Call { readonly command: string }
type Message = { readonly role?: string; readonly content?: string | readonly Block[] }

/** @param message A message of the request.
 * @returns The text of each of its text blocks.
 */
function textsOf(message: Message): string[] {
  if (typeof message.content === 'string') return [message.content]
  return (message.content ?? []).flatMap(({ type, text }) => (type === 'text' && text !== undefined ? [text] : []))
}

/** @param response Where the answer goes.
 * @param model The model asked for.
 * @param serial Number of the request, for an id of its own.
 * @param isStreamed Whether the request asked for server-sent events.
 * @param isCut Whether the connection closes after the first words.
 * @param call The call to answer with, if any.
 */
function answer(response: ServerResponse, model: string, serial: number, isStreamed: boolean, isCut = false, call?: Call): void {
  const stop = call === undefined ? 'end_turn' : 'tool_use'
  const input = call && { command: call.command, description: 'Run it' }
  const opened = call === undefined ? { type: 'text', text: '' } : { type: 'tool_use', id: `toolu_${String(serial)}`, name: 'Bash', input: {} }
  const words = { type: 'text_delta', text: isCut ? 'The first half' : 'ok' }
  const usage = { input_tokens: 1, output_tokens: 1 }
  const message = { id: `msg_${String(serial)}`, type: 'message', role: 'assistant', model, stop_sequence: null, usage }
  if (!isStreamed) {
    // Claude Code asks for the whole answer at once when the streamed one was cut off.
    if (isCut) {
      response.socket?.destroy()
      return
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ ...message, content: [input === undefined ? { type: 'text', text: 'ok' } : { ...opened, input }], stop_reason: stop }))
    return
  }
  const events = [
    { type: 'message_start', message: { ...message, content: [], stop_reason: null } },
    { type: 'content_block_start', index: 0, content_block: opened },
    { type: 'content_block_delta', index: 0, delta: input === undefined ? words : { type: 'input_json_delta', partial_json: JSON.stringify(input) } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } },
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
      // A failed turn leaves no reply, so Claude Code sends its message again, a block of its own, ahead of the next one.
      const users = data.messages.filter(message => message.role === 'user').flatMap(textsOf)
      const newest = users.at(-1) ?? ''
      const script = /^FAIL (\w+)/u.exec(newest)?.[1] ?? 'ok'
      const isKeyed = request.headers['x-api-key'] === key || request.headers.authorization === `Bearer ${key}`
      seen.push({ path, isKeyed, script, users })
      const failure = failures[isKeyed ? script : '401']
      if (failure !== undefined) {
        const refuse = () => {
          response.writeHead(failure.status, { 'content-type': 'application/json', ...failure.status === 429 ? { 'retry-after': '1' } : {} })
          response.end(JSON.stringify({ type: 'error', error: { type: failure.type, message: failure.message } }))
        }
        setTimeout(refuse, newest === 'LATE' ? lateMs : 0)
        return
      }
      // Left unanswered until the command gives up or the endpoint closes.
      if (script === 'timeout') return
      if (script === 'drop') {
        request.socket.destroy()
        return
      }
      const last = data.messages.findLast(message => message.role === 'user')
      const isResult = Array.isArray(last?.content) && last.content.some((block: Block) => block.type === 'tool_result')
      const command = isResult ? undefined : /^RUN (.+)$/mu.exec(newest)?.[1]
      answer(response, data.model, seen.length, data.stream === true, script === 'cut', command === undefined ? undefined : { command })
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

/** @returns The real command on the PATH, or undefined when there is none. */
export function realClaude(): string | undefined {
  try {
    return execFileSync('/usr/bin/which', ['claude'], { encoding: 'utf8' }).trim() || undefined
  } catch {
    // `which` exits non-zero when there is no such command, which only means the run is skipped.
    return undefined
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

/** The real command, shut off as above, for a whole window: the daemon's PATH, a configuration directory of its own that is signed
 * in nowhere, and the deployment patch that gives both to the Claude provider.
 * @param sandbox The window's isolated home and environment.
 * @param claude The real command.
 * @param port The only port it may connect to.
 * @param more Variables of its process, and the module's `suppliers` as YAML.
 * @returns The patch, and how to stop the daemon once the Host has stopped.
 */
export function useOfflineClaude(
  sandbox: { home: string; env: NodeJS.ProcessEnv }, claude: string, port: number,
  more: { env: Record<string, string>; suppliers?: string },
) {
  const { home, env } = sandbox
  const bin = join(home, 'claude-bin')
  const directory = join(home, 'claude')
  mkdirSync(bin, { mode: 0o700 })
  mkdirSync(directory, { mode: 0o700 })
  writeOfflineClaude(bin, claude, port)
  env.PATH = `${bin}:${env.PATH ?? ''}`
  const local = '127.0.0.1,localhost'
  const settings = { env: { ...claudeEnvironment(directory), ...more.env, NO_PROXY: local, no_proxy: local } }
  const patch = join(home, 'claude.patch.yml')
  writeFileSync(patch, `- id: oa-paseo-runtime
  config:
    providers:
      claude: ${JSON.stringify(settings)}
- id: oa-agent-claude
  config:
    configDirectory: ${JSON.stringify(directory)}
${more.suppliers === undefined ? '' : `    suppliers: ${more.suppliers}\n`}`, { mode: 0o600 })
  /** Call it once the Host has stopped. */
  const stopDaemon = () => stopLeftDaemon(env)
  return { patch, stopDaemon }
}

/** @param port The endpoint's port.
 * @param credential Names its key.
 * @returns The endpoint as a connection of the Claude module, as YAML.
 */
export function fakeSupplier(port: number, credential: string): string {
  return JSON.stringify([{
    id: 'fake', label: 'Fake', baseUrl: `http://127.0.0.1:${String(port)}`, credential,
    models: [{ id: 'fake-model', label: 'Fake model', strengths: [] }],
  }])
}

/** A minimal stream-json command whose turn ends only when the test releases it. */
import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

if (process.argv.includes('--version')) {
  console.log('2.1.354 (Claude Code)')
  process.exit(0)
}
if (!process.argv.includes('stream-json')) process.exit(1)
const session = randomUUID()
const send = message => console.log(JSON.stringify(message))
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
for await (const line of createInterface({ input: process.stdin })) {
  const input = JSON.parse(line)
  if (input.type === 'control_request') {
    const response = input.request.subtype === 'initialize'
      ? { mcp_servers_applied: true, commands: [], agents: [], output_style: 'default', available_output_styles: [], models: [], account: {} }
      : {}
    send({ type: 'control_response', response: { subtype: 'success', request_id: input.request_id, response } })
  }
  if (input.type !== 'user') continue
  const common = { session_id: session, parent_tool_use_id: null }
  send({ type: 'system', subtype: 'init', ...common, uuid: randomUUID(), cwd: process.cwd(), model: 'fixture', permissionMode: 'default', tools: [], mcp_servers: [], slash_commands: [], agents: [], skills: [], plugins: [] })
  const home = process.env.HOME
  if (JSON.stringify(input.message).includes('hold this turn')) {
    writeFileSync(join(home, 'held'), JSON.stringify({ pid: process.pid, id: process.env.PASEO_AGENT_ID }), { flag: 'wx' })
    while (!existsSync(join(home, 'release'))) await delay(25)
    writeFileSync(join(home, 'finished'), String(process.pid))
  }
  const message = { id: randomUUID(), type: 'message', role: 'assistant', model: 'fixture', stop_reason: 'end_turn', content: [{ type: 'text', text: 'finished' }], usage }
  send({ type: 'assistant', ...common, uuid: randomUUID(), message })
  send({ type: 'result', ...common, uuid: randomUUID(), subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: 'finished', total_cost_usd: 0, usage, modelUsage: {}, permission_denials: [] })
}

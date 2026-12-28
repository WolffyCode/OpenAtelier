/** Synthetic ACP process. Record only the fixture prompt and isolation checks. */
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const home = process.env.HOME
if (!home || !existsSync(join(home, 'fixture'))) process.exit(1)
const output = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined || !method) continue
  if (method === 'initialize') {
    output({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, authMethods: [] } })
  } else if (method === 'session/new') {
    output({ id, result: { sessionId: randomUUID() } })
  } else if (method === 'session/prompt') {
    appendFileSync(join(home, 'received'), JSON.stringify({
      pid: process.pid, cwd: process.cwd(), prompt: params.prompt, isolated: !process.env.OA_PARENT_SENTINEL && !process.env.PASEO_HOST,
    }) + '\n')
    output({ method: 'session/update', params: {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'fixture reply' } },
    } })
    if (!existsSync(join(home, 'hold'))) output({ id, result: { stopReason: 'end_turn' } })
  } else {
    output({ id, result: {} })
  }
}

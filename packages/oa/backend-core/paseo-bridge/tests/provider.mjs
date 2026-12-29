/** Local stdio fixture. Only the conversation test's private home may receive a trace. */
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'

const home = process.env.HOME
if (!home || !existsSync(join(home, 'fixture'))) process.exit(2)
if (process.argv.includes('--version')) {
  console.log('codex-cli 0.140.0')
  process.exit(0)
}
if (!process.argv.includes('app-server')) process.exit(1)
const send = value => process.stdout.write(JSON.stringify(value) + '\n')
let threadId = randomUUID()
let turnId
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line)
  if (id === undefined) continue
  const respond = result => send({ id, result })
  const notify = (event, fields) => send({ method: event, params: { threadId, ...fields } })
  const turn = status => ({ turn: { id: turnId, status, items: [], error: null } })
  if (id === 123456) {
    appendFileSync(join(home, 'received'), JSON.stringify({ method: 'decision', decision: result.decision }) + '\n')
    notify('turn/completed', turn('completed'))
    continue
  }
  if (['turn/start', 'turn/interrupt', 'thread/start'].includes(method)) {
    appendFileSync(join(home, 'received'), JSON.stringify({
      method, input: params.input, cwd: params.cwd, model: params.model,
      approvalPolicy: params.approvalPolicy, sandbox: params.sandbox,
      isolated: !process.env.OA_PARENT_SENTINEL && !process.env.OPENAI_API_KEY,
    }) + '\n')
  }
  switch (method) {
    case 'initialize': respond({ userAgent: 'fixture' }); break
    case 'model/list': respond({ data: [{ id: 'fixture', isDefault: true, defaultReasoningEffort: 'medium' }] }); break
    case 'config/read': respond({ config: {} }); break
    case 'thread/read': respond({ thread: { id: params.threadId, modelProvider: 'openai', turns: [] } }); break
    case 'thread/resume':
      threadId = params.threadId
      appendFileSync(join(home, 'resume'), threadId + '\n')
      respond({ thread: { id: threadId, turns: [] }, model: 'fixture', approvalPolicy: 'on-request' })
      break
    case 'thread/start': respond({ thread: { id: threadId } }); break
    case 'turn/start':
      turnId = randomUUID()
      respond(turn('inProgress'))
      notify('turn/started', turn('inProgress'))
      if (params.input.some(item => item.text === 'ask')) {
        send({
          id: 123456, method: 'item/commandExecution/requestApproval',
          params: { itemId: randomUUID(), threadId, turnId, command: 'echo fixture', cwd: params.cwd },
        })
        break
      }
      if (!params.input.some(item => item.text === 'hold')) {
        const item = { id: randomUUID(), type: 'agentMessage', text: 'fixture answer' }
        notify('item/started', { turnId, item: { ...item, text: '' } })
        notify('item/agentMessage/delta', { turnId, itemId: item.id, delta: item.text })
        notify('item/completed', { turnId, item })
        notify('turn/completed', turn('completed'))
      }
      break
    case 'turn/interrupt':
      respond({})
      notify('turn/completed', turn('interrupted'))
      break
    default: respond({})
  }
}

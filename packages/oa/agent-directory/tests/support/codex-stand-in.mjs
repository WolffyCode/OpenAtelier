// A stand-in for the `codex` command: its version, and an app server that offers one model and answers nothing else.
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('codex-cli 0.177.4')
  process.exit(0)
}
if (!args.includes('app-server')) process.exit(1)
const model = {
  id: 'stand-in', model: 'stand-in', displayName: 'Stand-in', description: '', hidden: false, isDefault: true,
  supportedReasoningEfforts: [{ reasoningEffort: 'low', description: '' }], defaultReasoningEffort: 'low', inputModalities: ['text'],
}
const results = {
  initialize: { userAgent: 'stand-in', codexHome: '', platformFamily: 'unix', platformOs: 'macos' },
  'model/list': { data: [model], nextCursor: null },
  'collaborationMode/list': { data: [] },
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line)
  if (message.id === undefined) return
  const result = results[message.method]
  const reply = result ? { id: message.id, result } : { id: message.id, error: { code: -32601, message: 'not in the stand-in' } }
  process.stdout.write(JSON.stringify(reply) + '\n')
}).on('close', () => process.exit(0))

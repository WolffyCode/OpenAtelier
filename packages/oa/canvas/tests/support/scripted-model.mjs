/** Test-only model. The trigger is a message sent through the real composer. */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const { LlmAdapter } = await import(pathToFileURL(join(process.cwd(), 'packages/llm/llm/lib/index.js')).href)
const scripts = {
  delegate: ['subagent', { name: 'tree-child', description: 'Inspect tree child', prompt: 'Return the child receipt.' }],
  question: ['ask_user_question', { questions: [{
    id: 'choice', question: 'Pick a color', options: [{ label: 'Blue' }, { label: 'Green' }],
  }] }],
  workflow: ['workflow', {
    meta: { name: 'review-tree', description: 'Look at the tree from two sides' },
    script: "phase('Read')\nawait agent('Read the tree')\nphase('Check')\nreturn await agent('Check the tree')\n",
  }],
  schedule: ['schedule_create', {
    title: 'Morning tests', prompt: 'Run the tests and say what failed.', target: 'this_session',
    rrule: 'DTSTART;TZID=UTC:20300101T090000\nRRULE:FREQ=DAILY',
  }],
  approval: ['bash', {
    command: 'echo canvas > canvas-note.txt', description: 'Write one fixture note',
    sandbox_permissions: 'workspace-write', justification: 'Write the note in this temporary test workspace',
  }],
}
/** Calls of `scenario-files`, one after another: three files of different kinds, then one of them handed over. */
const fileCalls = [
  ['write', { file_path: 'src/App.tsx', content: 'export const App = () => null\n' }],
  ['write', { file_path: 'package.json', content: '{ "name": "demo" }\n' }],
  ['write', { file_path: 'readme.md', content: '# Demo\n' }],
  ['present', { files: [{ path: 'readme.md' }, { path: 'src/App.tsx' }] }],
]

function* callTool(id, [name, input]) {
  const args = JSON.stringify(input)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

class CanvasModelScript extends LlmAdapter {
  providerInfo(provider) { return { id: provider, name: 'Canvas script' } }
  async listModels(provider) { return [{ provider, id: 'scenario', name: 'Scenario', inputModalities: ['text'] }] }

  async *stream({ messages, purpose, signal }) {
    const last = messages.findLastIndex(message => JSON.stringify(message).includes('scenario-'))
    const completed = messages.slice(last + 1).some(message => JSON.stringify(message).includes('fixture-'))
    const text = purpose || completed || last < 0 ? '' : JSON.stringify(messages[last])
    const script = Object.keys(scripts).find(name => text.includes('scenario-' + name))
    if (script) {
      yield* callTool('fixture-' + script, scripts[script])
      return
    }
    if (!purpose && last >= 0 && JSON.stringify(messages[last]).includes('scenario-files')) {
      const since = JSON.stringify(messages.slice(last + 1))
      const next = fileCalls.findIndex((_, index) => !since.includes('fixture-files-' + index))
      if (next >= 0) {
        yield* callTool('fixture-files-' + next, fileCalls[next])
        return
      }
    }
    const hold = text.includes('scenario-hold')
    let answer = 'script completed'
    if (text.includes('scenario-check-parent')) {
      const leaked = JSON.stringify(messages).includes('independent child receipt')
      answer = leaked ? 'unexpected delivery' : 'parent isolated'
    }
    if (text.includes('scenario-independent')) answer = 'independent child receipt'
    if (hold) answer = 'waiting on the card'
    if (text.includes('scenario-link')) answer = '[Read the note](./canvas-note.txt)'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: answer }
    if (hold) {
      const run = /scenario-hold ([01])/u.exec(text)?.[1]
      if (run) signal.addEventListener('abort', () => {
        appendFileSync(join(process.env.HOME, 'stopped-runs'), run)
      }, { once: true })
      await delay(30000, undefined, { signal })
    }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

export const inject = ['llm']
export function apply(ctx) {
  ctx.llm.registerAdapter(['canvas-script'], new CanvasModelScript())
}

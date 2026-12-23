/** Test-only model. The trigger is a message sent through the real composer. */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const { LlmAdapter, LlmError } = await import(pathToFileURL(join(process.cwd(), 'packages/llm/llm/lib/index.js')).href)
const scripts = {
  delegate: ['subagent', { name: 'tree-child', description: 'Inspect tree child', prompt: 'Return the child receipt.' }],
  // A subagent the model gives up on.
  lost: ['subagent', { name: 'lost-child', description: 'Read the big fixture', prompt: 'Read fixtures/tree-big.json. (scenario-broken)' }],
  // A subagent whose answer is cut off.
  trimmed: ['subagent', { name: 'long-child', description: 'Copy the big fixture', prompt: 'Copy fixtures/tree-big.json. (scenario-limit)' }],
  // A subagent that works on after its call returned.
  errand: ['subagent', { name: 'busy-child', description: 'Count the fixtures', prompt: 'Count the fixtures. (scenario-slow)' }],
  // A subagent that does not come to an end by itself.
  endless: ['subagent', { name: 'held-child', description: 'Watch the fixtures', prompt: 'Watch the fixtures. (scenario-hold)' }],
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
/**
 * Calls made one after another. `scenario-files`: three files of different kinds, then one of them handed over;
 * `scenario-blocks`: a file written, changed and read, a command that succeeds and one that fails.
 */
const chains = {
  files: [
    ['write', { file_path: 'src/App.tsx', content: 'export const App = () => null\n' }],
    ['write', { file_path: 'package.json', content: '{ "name": "demo" }\n' }],
    ['write', { file_path: 'readme.md', content: '# Demo\n' }],
    ['present', { files: [{ path: 'readme.md' }, { path: 'src/App.tsx' }] }],
  ],
  blocks: [
    ['write', { file_path: 'src/tree.ts', content: 'export function visibleNodes(root: TreeNode) {\n  return flatten(root)\n}\n' }],
    ['edit', { file_path: 'src/tree.ts', old_string: '  return flatten(root)', new_string: "  const nodes = flatten(root) // 先摊平\n  return nodes.filter(node => node.name !== '')" }],
    ['read', { file_path: 'src/tree.ts' }],
    ['bash', { command: 'printf "\\033[32m\\342\\234\\223\\033[0m tree.spec.ts\\n\\033[32m\\342\\234\\223\\033[0m rows.spec.ts\\n"', description: 'Run the tests' }],
    ['bash', { command: 'printf "\\033[32mok\\033[0m src/tree.ts\\n"; exit 1', description: 'Check the tree' }],
  ],
}

/** The reply to `scenario-blocks`: each kind of block a reply can hold. */
const sampleCode = `export function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  const keep = new Set<string>() // 命中的和它们的上级
  for (const node of nodes) {
    if (!node.name.includes(query)) continue
    keep.add(node.id)
  }
  return nodes.filter(node => keep.has(node.id))
}`
const longCode = Array.from({ length: 30 }, (_, index) => `const row${index + 1}: number = ${index + 1}`).join('\n')
const blocks = ['核心就这几行：', '```typescript', sampleCode, '```', '整个文件是这样：', '```typescript', longCode, '```',
  '这条任务现在是这样：', '```json', JSON.stringify({ id: 'UI-128', done: false, estimate: 3, labels: ['tree'] }, null, 2), '```',
  '改这一处就行：', '```diff', '--- a/tree.ts\n+++ b/tree.ts\n@@ -1,3 +1,4 @@\n export function visibleNodes(root: TreeNode[]) {\n-  return flatten(root)\n+  const nodes = flatten(root)\n+  return nodes\n }', '```',
  '跟原来的写法比：', '', '| 节点数 | 藏 DOM | 数据层过滤 | 快了 |', '|---|---|---|---|', '| 1,000 | 8 毫秒 | 1 毫秒 | 8 倍 |', '| 5,000 | 41 毫秒 | 5 毫秒 | 8.2 倍 |', '| 10,000 | 86 毫秒 | 9 毫秒 | 9.6 倍 |', '',
  '时间花在这几步：', '', '| 步骤 | 用时 |', '|---|---|', '| 摊平 | 12 毫秒 |', '| 过滤 | 5 毫秒 |', '| 画出来 | 24 毫秒 |', '',
  '![目录树](./tree.png)', '',
  'blocks written'].join('\n')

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
    const asked = purpose || last < 0 ? '' : JSON.stringify(messages[last])
    const chain = Object.keys(chains).find(name => asked.includes('scenario-' + name))
    if (chain) {
      const since = JSON.stringify(messages.slice(last + 1))
      const next = chains[chain].findIndex((_, index) => !since.includes(`fixture-${chain}-${index}`))
      if (next >= 0) {
        yield* callTool(`fixture-${chain}-${next}`, chains[chain][next])
        return
      }
    }
    if (text.includes('scenario-broken')) throw new LlmError('No quota is left', 'QUOTA')
    if (text.includes('scenario-slow')) await delay(2000, undefined, { signal })
    const hold = text.includes('scenario-hold')
    let answer = 'script completed'
    if (text.includes('scenario-check-parent')) {
      const leaked = JSON.stringify(messages).includes('independent child receipt')
      answer = leaked ? 'unexpected delivery' : 'parent isolated'
    }
    if (text.includes('scenario-independent')) answer = 'independent child receipt'
    if (chain === 'blocks') answer = blocks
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
    yield { type: 'finish', reason: { kind: text.includes('scenario-limit') ? 'max-tokens' : 'stop' } }
  }
}

export const inject = ['llm']
export function apply(ctx) {
  ctx.llm.registerAdapter(['canvas-script'], new CanvasModelScript())
}

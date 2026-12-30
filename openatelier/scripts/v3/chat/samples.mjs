import { writeFileSync } from 'node:fs'
import { projectTimelineRows } from '../../../../packages/oa/paseo-service/runtime/node_modules/@getpaseo/server/dist/server/server/agent/timeline-projection.js'

/** Native inputs for the two adapters. No command, URL or file in a tool result is executed. */
export function tools(family) {
  const path = 'src/cache.ts'
  const url = 'https://docs.invalid/cache'
  const task = '检查清理缓存的边界'
  if (family === 'claude') return [
    ['Bash', { command: 'git status' }, '工作树干净', { stdout: '工作树干净', stderr: '', interrupted: false }],
    ['Read', { file_path: path, offset: 1, limit: 2 }, 'const ttl = 30'],
    ['Edit', { file_path: path, old_string: '30', new_string: '60' }, '已替换'],
    ['Write', { file_path: 'test.ts', content: 'check(60)' }, '已写入'],
    ['Grep', { pattern: 'ttl', path: 'src' }, path + ':1:const ttl = 30'],
    ['Glob', { pattern: 'src/*.ts' }, path],
    ['WebSearch', { query: 'cache' }, url],
    ['WebFetch', { url, prompt: '提取表格' }, '表格'],
    ['TodoWrite', { todos: [{ content: task, status: 'completed', activeForm: '检查中' }] }, '已更新'],
    ['Agent', { description: task, subagent_type: 'Explore', prompt: task }, '检查完成'],
    ['mcp__fixture__lookup', { key: 'cache' }, '60'],
    ['Unrecognized', { raw: null }, '原始结果'],
  ].map(([name, input, output, result]) => ({ type: 'tool', name, input, output, result }))
  if (family !== 'codex') throw new Error('Unknown provider')
  return [
    { type: 'commandExecution', command: 'git status', cwd: '/work', aggregatedOutput: '工作树干净', exitCode: 0 },
    { type: 'fileChange', changes: [{ path, kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-30\n+60\n' }] },
    { type: 'fileChange', changes: [{ path: 'test.ts', kind: { type: 'add' }, diff: '+check(60)' }] },
    { type: 'webSearch', query: 'cache', results: [{ title: '缓存', url }] },
    { type: 'mcpToolCall', server: 'fixture', tool: 'lookup', arguments: { key: 'cache' },
      result: { content: [{ type: 'text', text: '60' }] } },
    { type: 'collabAgentToolCall', tool: 'spawnAgent', prompt: task, receiverThreadIds: ['child'],
      agentsStates: { child: { status: 'completed', message: '检查完成' } } },
  ].map(item => ({ type: 'tool', item }))
}

export function requests(family) {
  const options = [{ label: '保留', description: '保持现状' }, { label: '删除', description: '清空缓存' }]
  const question = { header: '缓存', question: '旧缓存怎么处理？', options }
  const approval = { type: 'ask', input: { command: 'echo fixture' } }
  const plan = '## 计划\n1. 备份\n2. 清理'
  if (family === 'claude') return {
    approval, edit: { type: 'ask', name: 'Edit', input: { file_path: 'a.ts', old_string: '1', new_string: '2' } },
    question: { type: 'ask', name: 'AskUserQuestion', input: { questions: [{ ...question, multiSelect: false }] } },
    plan: { type: 'ask', name: 'ExitPlanMode', input: { plan } },
  }
  if (family !== 'codex') throw new Error('Unknown provider')
  return {
    approval, edit: { type: 'ask', method: 'item/fileChange/requestApproval', input: { reason: '清理缓存' },
      item: { type: 'fileChange', changes: [{ path: 'a.ts', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-1\n+2\n' }] } },
    question: { type: 'ask', method: 'item/tool/requestUserInput',
      input: { questions: [{ ...question, id: 'cache', isOther: true, isSecret: false }] } },
    plan: { type: 'tool', item: { type: 'plan', text: plan } },
  }
}

// A real PNG, including its bytes for loading from the fixture's private upload directory.
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

/** Raw stream for a requested projected size. Each five events become four visible entries. */
export function rawHistory(count, directory = '/work') {
  if (![200, 2000, 5000].includes(count)) throw new RangeError('Expected 200, 2000 or 5000 entries')
  const entries = Array.from({ length: count / 4 * 5 }, (_, index) => {
    const n = Math.floor(index / 5) + 1
    const seq = index + 1
    const path = 'src/cache-' + n + '.ts'
    const fileName = 'case-' + n + '.png'
    const code = 'const ttl = ' + n + '\nexport const expired = age => age > ttl'
    const block = '检查 **' + path + '**\n\n```ts\n' + code + '\n\n```\n'
    const table = '| 文件 | 状态 |\n| --- | --- |\n| ' + path + ' | 通过 |'
    const detail = { type: 'shell', command: 'test ' + path, cwd: directory }
    const provider = n % 2 ? 'claude' : 'codex'
    const tool = { type: 'tool_call', name: provider === 'claude' ? 'Bash' : 'commandExecution',
      callId: 'call-' + n, error: null, metadata: { batch: n } }
    if (n % 5 === 1) Object.assign(tool, { name: 'Read', detail: { type: 'read', filePath: path } })
    if (n % 5 === 2) Object.assign(tool, { name: 'Edit', detail: { type: 'edit', filePath: path,
      oldString: 'const ttl = 0', newString: code } })
    function item() {
      switch (index % 5) {
        case 0: return { type: 'user_message', text: '核对第 ' + n + ' 批缓存过期时间', clientMessageId: 'u-' + n,
          ...(n % 8 ? {} : { images: [{ id: 'img-' + n, fileName, path: directory + '/' + fileName,
            mimeType: 'image/png', size: png.length }] }) }
        case 1: return { type: 'reasoning', text: '先看重试次数，再比较超时边界。'.repeat(n % 7 + 1) }
        case 2: return { ...tool, status: 'running', detail: tool.detail ?? detail }
        case 3:
          if (tool.detail) return { ...tool, status: 'completed', detail: tool.detail.type === 'read'
            ? { ...tool.detail, content: code } : tool.detail }
          return { ...tool, status: 'completed', detail: { ...detail, exitCode: 0,
          output: Array.from({ length: n % 20 ? 4 : 480 }, (_, i) => path + ':' + (i + 1) + ' 断言通过').join('\n') } }
        case 4: return { type: 'assistant_message', messageId: 'a-' + n, text: block + table + '\n\n完成第 ' + n + ' 批。' }
      }
    }
    return { item: item(), turnId: 'turn-' + n, provider, seqStart: seq, seqEnd: seq,
      timestamp: new Date(Date.UTC(2026, 0, 1) + index * 1100).toISOString(),
      sourceSeqRanges: [{ startSeq: seq, endSeq: seq }], collapsed: [] }
  })
  return entries
}

/** Use the installed server's real projection, preserving the original sequence numbers and cursor boundaries. */
export function history(count, directory) {
  const entries = projectTimelineRows({ rows: rawHistory(count, directory), mode: 'projected' })
  if (entries.length !== count) throw new Error('Unexpected projected timeline size')
  return entries
}

/** Only populate a caller-created fixture directory. Never overwrite an existing image. */
export function materialize(count, directory) {
  if (!directory) throw new Error('Missing private image directory')
  const entries = history(count, directory)
  for (const { item } of entries) {
    for (const image of item.images ?? []) writeFileSync(image.path, png, { flag: 'wx', mode: 0o600 })
  }
  return entries
}

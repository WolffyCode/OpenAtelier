/** Exercise both installed adapters, including the wire response that the provider actually receives. */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import { test } from 'node:test'
import { discard } from '../../../apps/web/tests/deployment.ts'
import { direct, stage } from './pair.mjs'
import { requests, tools } from './samples.mjs'

for (const family of ['claude', 'codex']) test(family + ' 原生子任务、编辑预览和按编号逆序回答', { timeout: 45000 }, async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-adapter-'))
  const before = process.env.OA_DATA_ROOT
  t.after(() => {
    process.env.OA_DATA_ROOT = before
    discard(root)
  })
  const { approval, edit, question } = requests(family)
  const side = stage(root, family, { turns: [
    { prompt: '并行', steps: [{ type: 'parallel', requests: [question, edit, approval] }, ...tools(family),
      { type: 'text', text: '结束' }] },
  ] })
  process.env.OA_DATA_ROOT = side.dataRoot
  await direct(side, async ({ workspace, client }) => {
    const { cwd, id: workspaceId } = workspace
    await t.waitFor(async () => {
      const catalog = await client.getProvidersSnapshot({ cwd })
      assert.ok(catalog.entries.some(row => row.provider === family && row.status === 'ready'))
    }, { timeout: 15000 })
    const { id } = await client.createAgent({ cwd, workspaceId, provider: family, initialPrompt: '并行',
      clientMessageId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID() })
    const current = async () => (await client.fetchAgent({ agentId: id })).agent
    await t.waitFor(async () => assert.equal((await current()).pendingPermissions.length, 3), { timeout: 10000 })
    const pending = (await current()).pendingPermissions
    const change = pending.find(request => request.detail?.type === 'edit')
    const ask = pending.find(request => request.kind === 'question')
    assert.ok(change && ask)
    assert.ok(change.detail.filePath.endsWith('a.ts'))
    if (family === 'codex') assert.match(change.detail.unifiedDiff, /-1\n\+2/u)
    else assert.equal(change.detail.newString, '2')
    const command = pending.find(request => request !== change && request !== ask)
    for (const request of [command, change, ask]) {
      const response = request === ask
        ? { behavior: 'allow', updatedInput: { ...ask.input, answers: { 缓存: '删除', '旧缓存怎么处理？': '删除' } } }
        : { behavior: 'allow', selectedActionId: 'accept' }
      await client.respondToPermissionAndWait(id, request.id, response)
    }
    await t.waitFor(async () => assert.equal((await current()).status, 'idle'), { timeout: 10000 })
    const packets = side.read().filter(row => row.type === 'input').map(row => row.packet)
    if (family === 'claude') {
      const answers = packets.filter(p => p.type === 'control_response')
      assert.equal(answers.length, 3)
      assert.equal(answers[2].response.response.updatedInput.answers['旧缓存怎么处理？'], '删除')
      const children = await client.listProviderSubagents(id)
      assert.equal(children.subagents.length, 1)
      assert.equal(children.subagents[0].status, 'completed')
    } else {
      const answers = packets.filter(p => p.result && !p.method)
      assert.equal(answers.length, 3)
      assert.deepEqual(answers.map(p => p.id), [123459, 123458, 123457])
      assert.deepEqual(answers[2].result, { answers: { cache: { answers: ['删除'] } } })
    }
    const { entries } = await client.fetchAgentTimeline(id, {
      direction: 'tail', limit: 100, projection: 'projected', wholeTurns: true,
    })
    assert.ok(entries.some(row => row.item.detail?.type === 'sub_agent'))
    if (family === 'claude') assert.ok(entries.some(row =>
      row.item.name === 'Unrecognized' && row.item.detail?.type === 'unknown'))
  })
})

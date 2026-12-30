import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentPermissionRequest } from '@openatelier/contracts-backend'
import { testPage } from '@openatelier/frontend-browser-test'
import { id } from '../model/fixtures.ts'
import type * as Fixture from './question.browser.ts'

const open = testPage('https://approvals.test/', { entry: 'tests/views/question.browser.ts', globalName: 'fixture' })
type Window = { fixture: typeof Fixture; current: Awaited<ReturnType<typeof Fixture.approval>> }
type Action = NonNullable<AgentPermissionRequest['actions']>[number]
const session: Action = { id: 'mcp_persist_session', label: '这段对话都允许', behavior: 'allow', variant: 'secondary' }
const always: Action = { id: 'mcp_persist_always', label: '永远允许', behavior: 'allow', variant: 'secondary' }
const refuse: Action = { id: 'decline', label: '不同意', behavior: 'deny', variant: 'danger', intent: 'dismiss' }
const once: Action = { id: 'once', label: '仅本次', behavior: 'allow', variant: 'primary' }
const fallback: Action[] = [
  { id: 'reject', label: '拒绝', behavior: 'deny', variant: 'danger', intent: 'dismiss' },
  { id: 'accept', label: '允许一次', behavior: 'allow', variant: 'primary' },
]
const tool: AgentPermissionRequest = { id: 'tool', provider: 'codex', name: 'Read', kind: 'tool', input: { file: 'sample' } }

for (const [name, actions] of [
  ['只给会话', [session]], ['只给永久', [always]], ['两种都给', [refuse, always, once, session]],
  ['没给动作', undefined], ['空动作', []],
] as const) {
  test('工具动作逐项保留标签、顺序、样式与实际回包 · ' + name, async (t) => {
    const { page, errors } = await open()
    t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
    const expected = actions?.length ? actions : fallback
    for (const [index, action] of expected.entries()) {
      await page.evaluate(async (request) => {
        const w = window as unknown as Window
        w.current = await w.fixture.approval(request, 260)
      }, { ...tool, actions: actions && [...actions] })
      const buttons = page.locator('.answers button')
      assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(node => [
        node.textContent, node.getAttribute('data-variant'), node.getAttribute('data-intent'),
      ])), expected.map(item => [item.label, item.variant ?? null, item.intent ?? null]))
      await buttons.nth(index).click({ timeout: 2000 })
      const sent = await page.evaluate(() => (window as unknown as Window).current.decisions())
      assert.deepEqual(sent, [[id, tool.id, { behavior: action.behavior, selectedActionId: action.id,
        ...(action.behavior === 'deny' && { message: 'Denied by user' }) }]])
      await page.evaluate(() => (window as unknown as Window).current.close())
    }
  })
}

test('优先显示原始说明、命令和目录，编辑显示差异，缺详情时保留输入', async (t) => {
  const { page, errors } = await open()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  const show = async (request: AgentPermissionRequest) => {
    await page.evaluate(async (request) => {
      const w = window as unknown as Window
      await w.current?.close()
      w.current = await w.fixture.approval(request)
    }, request)
    return page.locator('.request-body')
  }
  const shell = await show({ ...tool, description: '原始原因', input: { description: '其他', command: 'old', cwd: '/old' },
    detail: { type: 'shell', command: 'echo a\u202eb', cwd: '/current' } })
  assert.equal(await shell.locator('p').textContent(), '原始原因')
  assert.equal(await shell.locator('pre').textContent(), 'echo a⟨U+202E⟩b')
  assert.match(await shell.locator('.cwd').textContent() ?? '', /\/current/)
  const edit = await show({ ...tool, detail: { type: 'edit', filePath: 'a.ts', oldString: 'one', newString: 'two' } })
  assert.equal(await edit.locator('.code-head span').textContent(), 'a.ts')
  assert.equal(await edit.locator('.removed').textContent(), '- one')
  assert.equal(await edit.locator('.added').textContent(), '+ two')
  const extra = { command: 'echo sample', flags: ['extra'] }
  assert.equal(await (await show({ ...tool, input: extra })).locator('pre').textContent(), JSON.stringify(extra))
  const raw = await show(tool)
  assert.equal(await raw.locator('pre').textContent(), JSON.stringify(tool.input))
})

for (const [provider, choices] of [
  ['claude', ['reject', 'implement']], ['claude', ['reject', 'implement', 'implement_resume']], ['codex', ['dismiss', 'implement']],
] as const) {
  test(provider + ' 计划按原编号实施或拒绝 · ' + choices.length + ' 个动作', async (t) => {
    const { page, errors } = await open()
    t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
    const actions: Action[] = choices.map((id, index) => ({
      id, label: id === 'implement_resume' ? 'Implement with Bypass' : id, behavior: index ? 'allow' : 'deny',
    }))
    for (const [index, action] of actions.entries()) {
      await page.evaluate(async (request) => {
        const w = window as unknown as Window
        w.current = await w.fixture.approval(request)
      }, { id: 'plan', kind: 'plan', provider, name: 'Plan', input: { plan: '执行步骤' }, actions } as AgentPermissionRequest)
      const buttons = page.locator('.plan-footer .answers button')
      assert.equal(await buttons.count(), actions.length)
      await buttons.nth(index).click({ timeout: 2000 })
      assert.deepEqual(await page.evaluate(() => (window as unknown as Window).current.decisions()), [
        [id, 'plan', { behavior: action.behavior, selectedActionId: action.id,
          ...(action.behavior === 'deny' && { message: 'Denied by user' }) }],
      ])
      await page.evaluate(() => (window as unknown as Window).current.close())
    }
  })
}

for (const source of ['前后两段文字', '现成补丁']) {
  test('编辑批准标出路径和差异中的不可见字符 · ' + source, async (t) => {
    const { page, errors } = await open()
    t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
    const oldString = 'check()\u200b'
    const newString = 'run() \u202e// safe'
    const edit = source === '现成补丁' ? { unifiedDiff: '@@ -1 +1 @@\n-' + oldString + '\n+' + newString + '\n' }
      : { oldString, newString }
    const detail = { type: 'edit', filePath: 'src/\u202eexample.ts', ...edit } as const
    await page.evaluate(async (request) => {
      const w = window as unknown as Window
      w.current = await w.fixture.approval(request)
    }, { ...tool, name: 'Edit', detail })
    const box = page.locator('.approval .code-box')
    assert.equal(await box.locator('.code-head span').textContent(), 'src/⟨U+202E⟩example.ts')
    assert.equal(await box.locator('.removed').textContent(), '- check()⟨U+200B⟩')
    assert.equal(await box.locator('.added').textContent(), '+ run() ⟨U+202E⟩// safe')
    assert.doesNotMatch(await box.textContent() ?? '', /\p{Cf}/u)
    assert.deepEqual(await page.evaluate(() => (window as unknown as Window).current.decisions()), [])
  })
}

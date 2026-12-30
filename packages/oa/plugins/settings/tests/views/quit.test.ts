import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TerminalInfo } from '@openatelier/contracts-backend'
import { quitQuestion } from '../../src/client/views/quit.ts'

function terminal(change: Partial<TerminalInfo>): TerminalInfo {
  return { id: 'one', title: 'acme-api', cwd: '/work/acme-api', program: null, state: 'running', exitCode: null, attention: false,
    cols: 80, rows: 24, startedAt: '2026-01-01T00:00:00.000Z', ...change }
}

function conversations(...titles: (string | null)[]) {
  return titles.map((title, index) => ({ id: String(index), title }))
}

test('before quitting every terminal is named by its command and its tab, and every conversation by its title', () => {
  const terminals = [
    terminal({}),
    terminal({ program: 'claude', title: '会话过期时间改为 7 天' }),
    terminal({ program: 'npm run dev', title: 'npm run dev' }),
    terminal({ program: 'sleep 30 &&\ntrue', title: 'sleep 30 &&', cwd: '/' }),
  ]
  assert.equal(quitQuestion({ terminals, conversations: conversations('登录页改版', null) }), `还有 4 个终端、2 段对话在跑，退出后会一起结束：

终端　acme-api
终端　claude · 会话过期时间改为 7 天
终端　npm run dev · acme-api
终端　sleep 30 && · /
对话　登录页改版
对话　新对话`)
})

test('the question counts only what there is', () => {
  assert.equal(quitQuestion({ terminals: [terminal({})], conversations: [] }), '还有 1 个终端在跑，退出后会一起结束：\n\n终端　acme-api')
  assert.equal(quitQuestion({ terminals: [], conversations: conversations('登录页改版') }),
    '还有 1 段对话在跑，退出后会一起结束：\n\n对话　登录页改版')
  assert.equal(quitQuestion({ terminals: [], conversations: [] }), '')
})

test('when nobody knows which conversations run, the question says that they stop', () => {
  assert.equal(quitQuestion({ terminals: [], conversations: null }), '正在跑的对话也会停。')
  assert.equal(quitQuestion({ terminals: [terminal({})], conversations: null }),
    '还有 1 个终端在跑，退出后会一起结束：\n\n终端　acme-api\n\n正在跑的对话也会停。')
})

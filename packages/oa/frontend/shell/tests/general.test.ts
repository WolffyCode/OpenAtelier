import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TerminalInfo } from '@openatelier/contracts-backend'
import { quitQuestion } from '../src/general.ts'

function terminal(change: Partial<TerminalInfo>): TerminalInfo {
  return { id: 'one', title: 'acme-api', cwd: '/work/acme-api', program: null, state: 'running', exitCode: null, attention: false,
    cols: 80, rows: 24, startedAt: '2026-01-01T00:00:00.000Z', ...change }
}

test('before quitting every terminal is named by its command and its tab', () => {
  assert.equal(quitQuestion({ terminals: [
    terminal({}),
    terminal({ program: 'claude', title: '会话过期时间改为 7 天' }),
    terminal({ program: 'npm run dev', title: 'npm run dev' }),
    terminal({ program: 'sleep 30 &&\ntrue', title: 'sleep 30 &&', cwd: '/' }),
  ] }), `还有 4 个终端在跑，退出后会一起结束：

终端　acme-api
终端　claude · 会话过期时间改为 7 天
终端　npm run dev · acme-api
终端　sleep 30 && · /

正在跑的对话也会停。`)
})

test('without a terminal the question still says that conversations stop', () => {
  assert.equal(quitQuestion({ terminals: [] }), '正在跑的对话也会停。')
})

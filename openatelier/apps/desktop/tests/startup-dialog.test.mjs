import assert from 'node:assert/strict'
import test from 'node:test'
import { showStartupFailure, startupDetail } from '../src/startup-dialog.cjs'

test('the save refusal keeps the original reason and offers retry or keeping the old window', () => {
  const title = '还没换成新版'
  const detail = '后台没有回应，先不换新版。等一会儿再试一次。'
  for (const answer of [0, 1]) {
    const action = showStartupFailure(detail, title, 'oa:launch.unsaved', options => {
      assert.deepEqual(options, { type: 'error', message: title, detail, buttons: ['再试一次', '先不换'], defaultId: 0, cancelId: 1 })
      return answer
    })
    assert.equal(action, answer ? 'keep' : 'retry')
  }
})

test('a failed startup after handover does not offer a second handover', () => {
  assert.equal(showStartupFailure('error', '新版没起来', 'oa:launch.kept', options => {
    assert.deepEqual(options.buttons, ['退出'])
    return 0
  }), 'exit')
})

test('only startup faults point to the log, and only once this attempt was written', () => {
  assert.equal(startupDetail('oa:launch.unsaved', '保留原版', () => assert.fail('unexpected log')), '保留原版')
  assert.equal(startupDetail('oa:launch.failed', '无法启动', () => 'server.log'), '无法启动\n\n日志：server.log')
  assert.match(startupDetail('oa:launch.failed', '无法启动', () => { throw new Error() }), /未能写入/)
})

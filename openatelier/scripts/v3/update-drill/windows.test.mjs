import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { mainWindow } from './windows.mjs'

test('the GUI job cannot run from beta or publish a release', () => {
  const workflow = readFileSync(new URL('../../../../.github/workflows/oa-v3-public-check.yml', import.meta.url), 'utf8')
  assert.match(workflow, /branches: \[oa-verify-beta-window\]/)
  assert.match(workflow, /github\.ref == 'refs\/heads\/oa-verify-beta-window'/)
  assert.match(workflow, /persist-credentials: false/)
  assert.doesNotMatch(workflow, /secrets\b|\.token\b|GH_TOKEN|release\.mjs|id-token|write:|sudo\b|environment:/)
  assert.match(workflow, /runs-on: macos-15/)
})

test('only a single large application window owned by the requested PID qualifies', () => {
  const main = { pid: 11, layer: 0, width: 1024, height: 700, panel: false, id: 1 }
  const other = { ...main, pid: 22, id: 2 }
  for (const item of [other, { ...main, layer: 3 }, { ...main, panel: true }, { ...main, width: 100 }]) {
    assert.equal(mainWindow({ windows: [item] }, main.pid), undefined)
  }
  assert.equal(mainWindow({ windows: [main] }, main.pid), main)
  assert.throws(() => mainWindow({ windows: [main, other] }, main.pid))
})

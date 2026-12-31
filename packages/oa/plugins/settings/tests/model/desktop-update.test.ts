// Adapted from OpenAtelier 7875abbc, settings-about/tests/update-{state,model}.client.spec.ts.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { DesktopUpdateDetails } from '@openatelier/contracts-plugin'
import { UpdateModel } from '../../src/client/model/desktop-update/update-model.ts'
import { browserState, desktopState } from '../../src/client/model/desktop-update/update-state.ts'

const offer = { version: '0.8.1', notes: ['One', 'Two'], bytes: 100 }
const available = { source: 'feed', phase: 'available', version: '0.8.1', notes: '# One\n- Two', bytes: 100 } as const
const ready = { ...available, phase: 'ready' } as const
const settle = () => new Promise(resolve => setImmediate(resolve))

function fixture(status: () => Promise<DesktopUpdateDetails>, found: () => Promise<DesktopUpdateDetails> = async () => available) {
  const calls: string[] = []
  let push!: (value: DesktopUpdateDetails) => void
  const model = new UpdateModel({
    status, subscribe(next) { push = next; return () => calls.push('release') },
    check() { calls.push('check'); return found() },
    async download(version) { calls.push('download ' + version) },
    async install(version) { calls.push('install ' + version) },
    async cancelDownload() { calls.push('cancel') },
    async revealApplication() { calls.push('reveal') },
  }, { getSnapshot: () => undefined, subscribe: () => () => {} })
  const stop = model.follow()
  return { model, calls, stop, push }
}

test('open checks once, takes the download from the offer and requires separate approval to install', async () => {
  const { model, calls, stop, push } = fixture(async () => ({ source: 'feed', phase: 'idle' }))
  model.open()
  await settle()
  assert.deepEqual(model.getSnapshot().state, { kind: 'available', offer })
  assert.equal(model.waiting, true)
  model.download()
  push({ ...available, phase: 'downloading', percent: 33 })
  assert.equal(model.waiting, false)
  assert.equal(model.getSnapshot().state.kind, 'downloading')
  model.cancelDownload()
  push(ready)
  model.restart()
  model.dismiss()
  model.confirm()
  model.restart()
  model.confirm()
  stop()
  assert.deepEqual(calls, ['check', 'download 0.8.1', 'cancel', 'install 0.8.1', 'release'])
})

test('this version is the latest only once the feed was asked, whatever is pushed meanwhile', async () => {
  const idle = { source: 'feed', phase: 'idle' } as const
  const answer = Promise.withResolvers<DesktopUpdateDetails>()
  const { model, calls, stop, push } = fixture(async () => idle, () => answer.promise)
  const seen = new Set<string>()
  model.subscribe(() => seen.add(model.getSnapshot().state.kind))
  await settle()
  model.open()
  await settle()
  push({ ...idle, phase: 'checking' })
  push(idle)
  assert.deepEqual([...seen], ['checking'])
  answer.resolve(idle)
  await settle()
  assert.equal(model.getSnapshot().state.kind, 'current')
  stop()
  assert.deepEqual(calls, ['check', 'release'])
})

test('a newer push wins over a late status reply and invalidates an open confirmation', async () => {
  const answer = Promise.withResolvers<DesktopUpdateDetails>()
  const { model, calls, stop, push } = fixture(() => answer.promise)
  push(ready)
  answer.resolve({ source: 'feed', phase: 'idle' })
  await settle()
  assert.equal(model.getSnapshot().state.kind, 'ready')
  model.restart()
  push({ ...ready, version: '0.8.2' })
  model.confirm()
  stop()
  push(available)
  assert.deepEqual(calls, ['release'])
  assert.equal(model.getSnapshot().state.kind, 'ready')
})

test('a browser compares builds, errors retain the operation and only an answered check is current', () => {
  const current = { source: 'package', version: '0.8.0', build: 'aaaaaaaaaaaa' } as const
  assert.deepEqual(browserState(), { kind: 'web' })
  assert.deepEqual(browserState(current, { ...current, build: 'bbbbbbbbbbbb' }),
    { kind: 'page-old', page: 'aaaaaaaaaa', host: 'bbbbbbbbbb' })
  const idle = { source: 'feed', phase: 'idle' } as const
  assert.deepEqual(desktopState(idle, false), { kind: 'checking' })
  assert.deepEqual(desktopState(idle, true), { kind: 'current' })
  assert.deepEqual(desktopState({ ...idle, source: 'misplaced' }, true), { kind: 'misplaced' })
  assert.deepEqual(desktopState({ ...idle, source: 'none' }, false), { kind: 'own-build' })
  assert.deepEqual(desktopState({ ...idle, phase: 'error', failure: 'check-network' }, true),
    { kind: 'check-failed', why: 'network' })
  assert.deepEqual(desktopState({ ...available, phase: 'error', failure: 'download-space' }, true),
    { kind: 'download-failed', why: 'space', offer })
  assert.deepEqual(desktopState({ ...ready, phase: 'error', failure: 'install' }, true),
    { kind: 'install-failed', why: 'other', offer })
})

test('a browser compares only known versions, including source versions without a build', () => {
  const missing = { source: 'package', version: null, build: null } as const
  const current = { source: 'package', version: '0.7.0', build: '1111111111' } as const
  assert.deepEqual(browserState(current, missing), { kind: 'web' })
  assert.deepEqual(browserState(missing, current), { kind: 'web' })
  assert.deepEqual(browserState(current, { ...current, build: '2222222222' }),
    { kind: 'page-old', page: '1111111111', host: '2222222222' })
  const source = { source: 'source', version: '0.1.0', build: null } as const
  assert.deepEqual(browserState(source, { ...source, version: '0.1.1' }),
    { kind: 'page-old', page: '0.1.0', host: '0.1.1' })
  assert.deepEqual(browserState({ ...source, version: null }, source), { kind: 'web' })
})

test('a fresh page reads the prepared version without downloading or checking again', async () => {
  const { model, calls, stop } = fixture(async () => ready)
  await settle()
  model.open()
  await settle()
  assert.deepEqual(model.getSnapshot().state, { kind: 'ready', offer })
  model.restart()
  model.confirm()
  stop()
  assert.deepEqual(calls, ['install 0.8.1', 'release'])
})

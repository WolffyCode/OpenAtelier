import assert from 'node:assert/strict'
import test from 'node:test'
import { Shadow } from '../src/host/screen.ts'
import { setup } from './helpers.ts'
import { fill, memory, startFill, palette } from './screen-helpers.ts'

test('八个终端存满一万行；断开重接一百次，已断开的观看者可回收', async (t) => {
  const app = await setup()
  const screens: Shadow[] = []
  t.after(async () => {
    await Promise.all(screens.map(shadow => shadow.dispose()))
    await app.dispose()
  })
  const baseline = await memory()
  startFill(app.home)
  for (let i = 0; i < 8; i++) screens.push(new Shadow(app.open(String(i)).terminal, palette, 10_000, null))
  await Promise.all(screens.map(fill))
  for (const shadow of screens) assert.equal(shadow.emulator.buffer.active.length, 10_024)
  const filled = await memory()
  console.log('八个满历史的终端，MiB', { baseline, filled })
  const samples = []
  const listeners: WeakRef<(frame: unknown) => void>[] = []
  const shadow = screens[0]!
  async function reconnect() {
    let frames = 0
    const receive = () => { frames++ }
    const view = await shadow.attach(receive)
    assert.equal(frames, 2)
    listeners.push(new WeakRef(receive))
    view.close()
  }
  for (let i = 1; i <= 100; i++) {
    await reconnect()
    if (i % 20 === 0) samples.push(await memory())
  }
  console.log('每重连二十次，MiB', samples)
  assert.equal(listeners.filter(ref => ref.deref()).length, 0)
})

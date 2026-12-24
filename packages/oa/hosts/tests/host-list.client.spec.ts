// @vitest-environment jsdom
/** How this device knows a host: its name, picture and color, kept across windows. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { beforeEach, expect, it } from 'vitest'
import { HostList, LOOKS_KEY } from '../src/client/host-list.ts'
import { describeWindow } from '../src/client/window-diagnostics.ts'
import type { HostId } from '../src/contract.ts'

const MAC = brandString<HostId>('mac')
const MINI = brandString<HostId>('mini')
const makeList = () => new HostList([
  { id: MAC, name: 'MacBook Pro', isLocal: true, way: { kind: 'local' } },
  { id: MINI, name: 'Mac mini', isLocal: false, way: { kind: 'ssh', target: 'mini' } },
])

beforeEach(() => { localStorage.clear() })

it('changes one host, passes over a blank name, and has it again in the next window', () => {
  const list = makeList()
  expect(list.entries.getSnapshot()[0]).toMatchObject({ name: 'MacBook Pro', icon: 'laptop', color: 'sky' })
  list.relabel(MAC, { name: '  Work  ' })
  list.relabel(MAC, { icon: 'home' })
  list.relabel(MAC, { name: ' ', color: 'orchid' })
  const changed = { name: 'Work', icon: 'home', color: 'orchid' }
  expect(list.entries.getSnapshot()[0]).toMatchObject(changed)
  expect(makeList().entries.getSnapshot()[0]).toMatchObject(changed)
  expect(makeList().entries.getSnapshot()[1]).toMatchObject({ name: 'Mac mini', icon: 'laptop' })
})

it('falls back to the defaults for anything kept that is no look', () => {
  localStorage.setItem(LOOKS_KEY, JSON.stringify({ mac: { name: 3, icon: 'boat', color: '' }, mini: 'x' }))
  expect(makeList().entries.getSnapshot()).toMatchObject([{ name: 'MacBook Pro', icon: 'laptop', color: 'sky' }, { name: 'Mac mini' }])
})

it('tells how the window is connected without its address', () => {
  const text = describeWindow({ kind: 'page', address: '10.0.0.7:4870' }, { state: 'connected', since: 0 })
  expect(text).toContain('Window: web page')
  expect(text).toContain('Connection: connected since 1970-01-01T00:00:00.000Z')
  expect(text).not.toContain('10.0.0.7')
})

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/agent-contracts/public'
import { it, expect, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { IndexStore } from '../src/index-store.ts'
import { bind } from '../src/bindings.ts'
import { hostId, provider } from './provider.ts'

const disk = vi.hoisted(() => ({ corrupt: false }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    readFile: (path: string, encoding: BufferEncoding) =>
      disk.corrupt && path.includes('index.json.') ? Promise.resolve('torn') : fs.readFile(path, encoding),
  }
})

it('retains the last committed snapshot across an interrupted replacement and reopens it', async (context) => {
  const root = isolation(context).env.OA_DATA_ROOT
  const store = await IndexStore.open(root, hostId)
  const directory = join(root, 'oa/contract')
  const path = join(directory, 'index.json')
  const { adapter, session } = provider()
  try {
    await store.update(state => bind(state, adapter, session('kept')))
    const before = readFileSync(path, 'utf8')
    const files = readdirSync(directory)
    disk.corrupt = true
    await expect(store.update(state => bind(state, adapter, session('discarded')))).rejects.toMatchObject({ code: 'oa/storage' })
    expect(readFileSync(path, 'utf8')).toBe(before)
    expect(readdirSync(directory)).toEqual(files)
    expect(store.state.bindings.map(row => row.id)).toEqual(['kept'])
  } finally {
    disk.corrupt = false
    await store.close()
  }
  const restored = await IndexStore.open(root, hostId)
  try {
    expect(restored.state.bindings.map(row => row.id)).toEqual(['kept'])
  } finally { await restored.close() }
})

it('goes on from the index before the last change when the last one is damaged, and never from one of another Host', async (context) => {
  const root = isolation(context).env.OA_DATA_ROOT
  const path = join(root, 'oa/contract/index.json')
  const { adapter, session } = provider()
  const store = await IndexStore.open(root, hostId)
  expect(store.isRecovered).toBe(false)
  await store.update(state => bind(state, adapter, session('kept')))
  await store.update(state => bind(state, adapter, session('last')))
  await store.close()
  writeFileSync(path, '{"formatVersion":')
  const recovered = await IndexStore.open(root, hostId)
  expect([recovered.isRecovered, recovered.state.bindings.map(row => row.id)]).toEqual([true, ['kept']])
  await recovered.close()
  const damaged = readdirSync(join(root, 'oa/contract')).filter(name => name.includes('.damaged-'))
  expect(damaged.map(name => readFileSync(join(root, 'oa/contract', name), 'utf8'))).toEqual(['{"formatVersion":'])
  const again = await IndexStore.open(root, hostId)
  expect([again.isRecovered, again.state.bindings.map(row => row.id)]).toEqual([false, ['kept']])
  await again.close()
  await expect(IndexStore.open(root, brandString<HostId>('another'))).rejects.toMatchObject({ code: 'oa/storage' })
  // One that another version wrote is whole, so the older one never takes its place.
  const newer = JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')) as object, formatVersion: 99 })
  writeFileSync(path, newer)
  await expect(IndexStore.open(root, hostId)).rejects.toMatchObject({ code: 'oa/storage' })
  expect(readFileSync(path, 'utf8')).toBe(newer)
  for (const file of [path, path + '.previous']) writeFileSync(file, 'torn')
  await expect(IndexStore.open(root, hostId)).rejects.toMatchObject({ code: 'oa/storage' })
  expect(readFileSync(path, 'utf8')).toBe('torn')
})

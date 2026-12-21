import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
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

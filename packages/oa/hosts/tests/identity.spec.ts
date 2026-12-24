/** Host identity persists independently of the browser lifecycle. */
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { computerName } from '../src/computer.ts'
import LocalHostIdentity from '../src/index.ts'

afterEach(() => { vi.unstubAllEnvs() })

async function readIdentity() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(LocalHostIdentity).await()
  const identity = await ctx.localHostIdentity.describe()
  // The Host's other packages take the same identity, ready as soon as it is published.
  expect(ctx.oaHostSource.local()).toEqual({ ...identity, isLocal: true, online: true })
  return identity
}

async function createRoot() {
  const root = await mkdtemp(join(tmpdir(), 'oa-host-'))
  vi.stubEnv('OA_DATA_ROOT', root)
  return join(root, 'oa')
}

it('rejects a missing or relative data root before opening files', () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  for (const path of [undefined, 'relative']) {
    vi.stubEnv('OA_DATA_ROOT', path)
    expect(() => new LocalHostIdentity(ctx)).toThrow('OA_DATA_ROOT')
  }
})

it('concurrent windows and a later restart read the same generated id', async () => {
  const folder = await createRoot()
  const [first, second] = await Promise.all([readIdentity(), readIdentity()])
  expect(first.name).toBe(await computerName())
  expect(first.id).toMatch(/^[a-f0-9-]{36}$/u)
  expect(second).toEqual(first)
  expect(await readIdentity()).toEqual(first)
  expect(JSON.parse(await readFile(join(folder, 'host.json'), 'utf8'))).toEqual({ id: first.id })
})

it.each(['{', '{"id":"invalid"}'])('preserves corrupt contents before replacing %s', async (text) => {
  const folder = await createRoot()
  await mkdir(folder)
  await writeFile(join(folder, 'host.json'), text)
  const identity = await readIdentity()
  const files = await readdir(folder)
  const backups = files.filter(name => name.startsWith('host.json.bak-'))
  expect(backups).toHaveLength(1)
  expect(await readFile(join(folder, backups[0]!), 'utf8')).toBe(text)
  expect(await readIdentity()).toEqual(identity)
})

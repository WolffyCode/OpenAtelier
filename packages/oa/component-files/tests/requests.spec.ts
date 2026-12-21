/** The service itself, called with what TypeScript would not let through: nothing is done for it. */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isTestRun } from '../src/host/test-run.ts'
import FileChangesService from '../src/index.ts'

let folder: string
let ctx: Context

beforeEach(async () => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'oa-requests-')))
  writeFileSync(join(folder, 'a'), 'a')
  mkdirSync(join(folder, 'sub'))
  mkdirSync(join(folder, 'data', 'inside'), { recursive: true })
  vi.stubEnv('OA_DATA_ROOT', join(folder, 'data'))
  ctx = new Context()
  await ctx.plugin(FileChangesService, { trashFolder: join(folder, 'trash') })
})
afterEach(async () => {
  await ctx.fiber.dispose()
  vi.unstubAllEnvs()
  rmSync(folder, { recursive: true, force: true })
})

const at = (path: string) => ({ root: folder, path })

/** Call an endpoint with anything. */
async function call(name: 'create' | 'transfer' | 'trash' | 'restore', request: unknown): Promise<unknown> {
  try {
    if (name !== 'transfer') return await ctx.fileChanges[name](request as never)
    const frames: unknown[] = []
    for await (const frame of ctx.fileChanges.transfer(request as never, new AbortController().signal)) frames.push(frame)
    return frames
  } catch (error) {
    return Reflect.get(error as object, 'code')
  }
}

it('refuses each request that is not in its form, before anything is done', async () => {
  const move = { mode: 'move', source: at('a'), folder: at('sub'), name: 'a', onTaken: { type: 'fail' } }
  const wrong: (readonly [Parameters<typeof call>[0], unknown])[] = [
    ['transfer', { ...move, mode: 'cpy' }], ['transfer', { ...move, mode: undefined }], ['transfer', { ...move, onTaken: { type: 'keep' } }],
    ['transfer', { ...move, onTaken: 'replace' }], ['transfer', { ...move, source: { path: 'a' } }], ['transfer', { ...move, name: 1 }],
    ['create', { folder: at(''), path: 'new', isFolder: 'yes' }], ['create', undefined],
    ['trash', at('a')], ['trash', [{ root: folder }]], ['trash', ['a']], ['restore', 'receipt'], ['restore', [1]],
  ]
  for (const [name, request] of wrong) expect([name, request, await call(name, request)]).toEqual([name, request, 'gateway/bad-request'])
  expect([existsSync(join(folder, 'a')), existsSync(join(folder, 'sub', 'a')), existsSync(join(folder, 'new'))]).toEqual([true, false, false])
  expect(await call('transfer', move)).toMatchObject([{ type: 'done', name: 'a' }])
})

it('moves nothing that must stay, whatever the mode is called, and says that first', async () => {
  // Into itself as well: that it must stay is what the user is told.
  for (const into of ['sub', 'data/inside']) {
    const request = { mode: 'move', source: at('data'), folder: at(into), name: 'data', onTaken: { type: 'fail' } }
    expect(await call('transfer', request)).toBe('file-change/protected')
    expect(await call('transfer', { ...request, mode: 'MOVE' })).toBe('gateway/bad-request')
  }
  expect(existsSync(join(folder, 'data', 'inside'))).toBe(true)
})

it('takes the application for a test where the runner says so, or its data is among temporary files', () => {
  expect(isTestRun({ VITEST: 'true' })).toBe(true)
  expect(isTestRun({ OA_DATA_ROOT: join(tmpdir(), 'data') })).toBe(true)
  expect(isTestRun({ OA_DATA_ROOT: join(realpathSync(tmpdir()), 'data') })).toBe(true)
  expect(isTestRun({ OA_DATA_ROOT: join(homedir(), 'data') })).toBe(false)
  expect(isTestRun({})).toBe(false)
})

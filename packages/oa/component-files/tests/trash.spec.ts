/** The Mac's trash as the system's script runner is asked for it, with a stand-in for the runner: nothing is trashed here. */
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import FileChangesService from '../src/index.ts'
import { systemTrash, type RunProgram } from '../src/host/trash.ts'

const answers = (paths: readonly string[]): string => paths.map((path) => {
  if (path === '/gone') return '{"error":4}\n'
  if (path === '/locked') return '{"error":513}\n'
  return path === '/odd' ? '{"error":1}\n' : `${JSON.stringify({ path: `/trash${path}` })}\n`
}).join('')
/** The arguments before the paths. */
const SCRIPT_ARGUMENTS = 4

it('asks for many items a few at a time, and reads where each went or why it did not', async () => {
  const run = vi.fn<RunProgram>((_file, args) => Promise.resolve({ printed: answers(args.slice(SCRIPT_ARGUMENTS)) }))
  const paths = ['/gone', '/locked', '/odd', ...Array.from({ length: 20 }, (_, index) => `/${String(index)}`)]
  const results = await systemTrash('darwin', () => {}, run)(paths)
  expect(results.slice(0, 4)).toEqual([
    { code: 'file-change/not-found' }, { code: 'file-change/no-permission' }, { code: 'file-change/failed' }, { path: '/trash/0' },
  ])
  expect(results).toHaveLength(paths.length)
  expect(run.mock.calls.map(([file, args]) => [file, args.length - SCRIPT_ARGUMENTS])).toEqual([['/usr/bin/osascript', 20], ['/usr/bin/osascript', 3]])
})

it('counts what went before the runner was too slow, and goes on with the rest', async () => {
  const late = new Error('timed out')
  const run = vi.fn<RunProgram>()
    .mockResolvedValueOnce({ printed: `${answers(['/0', '/1'])}{"pa`, failure: late })
    .mockImplementation((_file, args) => Promise.resolve({ printed: answers(args.slice(SCRIPT_ARGUMENTS)) }))
  const report = vi.fn()
  const results = await systemTrash('darwin', report, run)(Array.from({ length: 21 }, (_, index) => `/${String(index)}`))
  expect([results[1], results[2], results[20]]).toEqual([{ path: '/trash/1' }, { code: 'file-change/failed' }, { path: '/trash/20' }])
  expect(report).toHaveBeenCalledExactlyOnceWith(late)
})

it('says that a system without a known trash has none', async () => {
  const run = vi.fn<RunProgram>()
  expect(await systemTrash('linux', () => {}, run)(['/a'])).toEqual([{ code: 'file-change/trash-unavailable' }])
  expect(run).not.toHaveBeenCalled()
})

it('gives a test that named no folder for it no trash at all', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'oa-trash-'))
  const ctx = new Context()
  try {
    writeFileSync(join(folder, 'a'), 'a')
    await ctx.plugin(FileChangesService, {})
    expect(await ctx.fileChanges.trash([{ root: folder, path: 'a' }])).toEqual([{ status: 'failed', code: 'file-change/trash-unavailable' }])
    expect(readdirSync(folder)).toEqual(['a'])
  } finally {
    await ctx.fiber.dispose()
    rmSync(folder, { recursive: true })
  }
})

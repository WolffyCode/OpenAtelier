/** The Mac's trash as the system's script runner is asked for it, with a stand-in for the runner: nothing is trashed here. */
import { expect, it, vi } from 'vitest'
import { systemTrash, type RunProgram } from '../src/host/trash.ts'

it('asks for many items a hundred at a time, and reads where each went or why it did not', async () => {
  const run = vi.fn<RunProgram>((_file, args) => Promise.resolve(JSON.stringify(args.slice(4).map((path) => {
    if (path === '/gone') return { error: 4 }
    if (path === '/locked') return { error: 513 }
    return path === '/odd' ? { error: 1 } : { path: `/trash${path}` }
  }))))
  const paths = ['/gone', '/locked', '/odd', ...Array.from({ length: 100 }, (_, index) => `/${String(index)}`)]
  const results = await systemTrash('darwin', run)(paths)
  expect(results.slice(0, 4)).toEqual([
    { code: 'file-change/not-found' }, { code: 'file-change/no-permission' }, { code: 'file-change/failed' }, { path: '/trash/0' },
  ])
  expect(results).toHaveLength(paths.length)
  expect(run.mock.calls.map(([file, args]) => [file, args.length - 4])).toEqual([['/usr/bin/osascript', 100], ['/usr/bin/osascript', 3]])
})

it('says that a system without a known trash has none', async () => {
  const run = vi.fn<RunProgram>()
  expect(await systemTrash('linux', run)(['/a'])).toEqual([{ code: 'file-change/trash-unavailable' }])
  expect(run).not.toHaveBeenCalled()
})

import { expect, test, vi } from 'vitest'
import * as leftovers from '../src/oa/leftovers.ts'
import { fixture } from './oa-fixture.ts'

test('one cleanup error logs a code but does not disable the CLI listener', async (context) => {
  const f = fixture(context)
  const clean = vi.spyOn(leftovers, 'cleanLeftovers').mockImplementationOnce(() => {
    throw Object.assign(new Error(f.root), { code: 'EACCES' })
  })
  try {
    await f.start()
    expect(f.log.mock.calls).toEqual([['EACCES', true]])
    expect(await f.command('ls')).toMatchObject({ kind: 'forward' })
  } finally {
    clean.mockRestore()
  }
})

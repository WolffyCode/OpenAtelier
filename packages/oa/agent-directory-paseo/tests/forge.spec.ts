/** Native search responses, including hosts without a repository or access to it. */
import { expect, it, vi } from 'vitest'
import { searchForge } from '../src/forge.ts'

it.each(['no_remote', 'cli_missing', 'unauthenticated', 'error'])('reports %s without exposing command output', async (authState) => {
  const search = vi.fn(async () => ({ items: [], authState, requestId: 'request', error: 'private diagnostic' }))
  expect(await searchForge({ searchForge: search }, '/project', '42')).toEqual({ items: [], problem: authState })
  expect(search).toHaveBeenCalledWith({ cwd: '/project', query: '42', limit: 20 })
})

it('distinguishes an unsupported host from an empty search', async () => {
  expect(await searchForge({}, '/project', '')).toEqual({ items: [], problem: 'unsupported' })
  const search = async () => ({ items: [], requestId: 'request', error: null })
  expect(await searchForge({ searchForge: search }, '/project', '')).toEqual({ items: [] })
})

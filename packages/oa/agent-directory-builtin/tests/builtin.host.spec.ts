/** Exercise real in-process DSH services through the directory in a built Desktop Host. */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { repository } from '../../../../apps/desktop/tests/harness.ts'
import { desktop } from '../../../../openatelier/tests/0311/desktop.ts'

it('creates, configures and manages two blank embedded Sessions through the actual Host', { timeout: 60_000 }, async (test) => {
  const entry = (path: string) => JSON.stringify(pathToFileURL(join(repository, path)).href)
  const script = readFileSync(join(import.meta.dirname, 'builtin-probe.mjs'), 'utf8')
    .replace("'directory-entry'", entry('packages/oa/agent-directory/lib/types/index.js'))
    .replace("'builtin-entry'", entry('packages/oa/agent-directory-builtin/lib/types/index.js'))
    .replace("'llm-entry'", entry('packages/llm/llm/lib/index.js'))
  const { host } = await desktop(test, script)
  const { url, authenticationCookie } = await host.start()
  const initial = await fetch(url, { headers: { cookie: authenticationCookie }, redirect: 'manual' })
  await initial.body?.cancel()
  expect(initial.status).toBe(200)
  const response = await fetch(new URL('/builtin-probe', url), { headers: { cookie: authenticationCookie }, redirect: 'manual' })
  const text = await response.text()
  expect(response.status, text).toBe(200)
  expect(JSON.parse(text)).toMatchObject({
    reading: true, distinct: true, blank: true, selected: true, renamed: true, archived: true, restored: true,
    claim: 'mine', unsupported: ['oa/unsupported', 'oa/unsupported', 'oa/unsupported', 'oa/unsupported'],
    calls: 0,
  })
  await host.stop()
})

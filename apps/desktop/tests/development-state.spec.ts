/** Development must not inherit a packaged application's data. */
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { checkDebugPorts, prepareDevelopmentState } from '../scripts/development-state.ts'

it('separates checkout data, documents and debugging ports before launch', () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-state-'))
  const environment = { DSH_HOME: '/unused', OA_DATA_ROOT: '/unused' }
  const first = prepareDevelopmentState(join(root, 'first'), '1', environment)
  const second = prepareDevelopmentState(join(root, 'second'), '1', {})
  expect(first.home).not.toBe(second.home)
  expect(first.portBase).toBeGreaterThan(1024)
  expect(JSON.parse(readFileSync(join(first.root, 'oa-root.json'), 'utf8'))).toMatchObject({ channel: 'dev' })
  expect(environment).toMatchObject({ DSH_HOME: first.home, OA_DATA_ROOT: first.root,
    OA_DOCUMENTS_DIRECTORY: join(first.root, 'documents'), DSH_TELEMETRY_DISABLED: '1' })
})

it('rejects duplicate and occupied ports', async () => {
  await expect(checkDebugPorts([9000, 9000])).rejects.toThrow('duplicate')
  const server = createServer()
  onTestFinished(() => { server.close() })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing listener')
  await expect(checkDebugPorts([address.port])).rejects.toMatchObject({ code: 'EADDRINUSE' })
})

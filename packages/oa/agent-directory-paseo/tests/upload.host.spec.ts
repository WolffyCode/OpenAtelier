/** Upload bytes behind the released private daemon, with stand-ins for both commands. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { upload } from '../src/upload.ts'
import { machine, signal } from './support/host-machine.ts'

test('the daemon stores separate copies under its private home and accepts exactly 50 MiB', { timeout: 120_000 }, async () => {
  const { paths, start, close } = await machine()
  const run = await start()
  try {
    const lease = await run.runtime.acquire(signal)
    try {
      const ids = new Set<string>()
      for (const bytes of [Buffer.from('列名\n甲'), Buffer.from('列名\n乙'), Buffer.alloc(50 * 1024 * 1024, 65)]) {
        const file = await upload(lease.client, { fileName: '测试.csv', mimeType: 'text/csv', bytes })
        expect(file.path).toBe(join(paths.data, 'paseo', 'uploads', file.id, '测试.csv'))
        expect(readFileSync(file.path).equals(bytes)).toBe(true)
        ids.add(file.id)
      }
      expect(ids.size).toBe(3)
    } finally {
      lease.release()
    }
  } finally {
    await run.stop()
    await close()
  }
})

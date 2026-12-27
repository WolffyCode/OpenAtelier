import { expect, test, vi } from 'vitest'
import { runOa } from '../src/index.ts'
import { fixture } from './fixture.ts'

for (const [argv, deadline] of [
  [['ls', '--json'], 30_000],
  [['daemon', 'restart', '--json'], 180_000],
  [['--json', 'restart'], 180_000],
] as const) {
  test(argv.join(' ') + ' times out only after the connected response deadline', async (context) => {
    const f = fixture(context)
    const received = Promise.withResolvers<undefined>()
    let count = 0
    f.publish(await f.listen('stall', (socket) => {
      socket.on('data', () => {
        count++
        socket.write('{')
        received.resolve(undefined)
      })
    }))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const out = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    try {
      const pending = runOa(argv, f.root)
      await received.promise
      await vi.advanceTimersByTimeAsync(deadline - 1)
      expect(out).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(await pending).toBe(1)
      expect(count).toBe(1)
      expect(out).toHaveBeenCalledOnce()
      const line = out.mock.calls[0]?.[0]
      expect(JSON.parse(String(line))).toMatchObject({ error: { code: 'OA_TIMEOUT' } })
    } finally {
      out.mockRestore()
      vi.useRealTimers()
    }
  })
}

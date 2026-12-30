const resumeMs = 10_000

/** Milliseconds on the clock that all local processes share. Changing the system time does not move it. */
export function monotonicMs() { return Number(process.hrtime.bigint()) / 1e6 }

/** A port left alone for longer may have served another program in the meantime. */
export function launchMode(goneAt: number | null, now: number): 'fresh' | 'resume' {
  return goneAt !== null && now - goneAt <= resumeMs ? 'resume' : 'fresh'
}

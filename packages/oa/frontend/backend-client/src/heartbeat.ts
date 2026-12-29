/** Probes check only this transport. They never reach the conversation service. */
export function heartbeat(ping: () => void, lost: () => void) {
  let timer: ReturnType<typeof setTimeout>
  let misses = 0
  let probing = false

  function schedule() {
    probing = false
    clearTimeout(timer)
    timer = setTimeout(probe, 10_000)
  }

  function probe() {
    probing = true
    timer = setTimeout(() => {
      if (++misses === 2) return lost()
      schedule()
    }, 15_000)
    ping()
  }

  schedule()
  return {
    activity() {
      misses = 0
      if (probing) schedule()
    },
    stop() { clearTimeout(timer) },
  }
}

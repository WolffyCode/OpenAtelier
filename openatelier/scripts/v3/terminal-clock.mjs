import { load } from './terminal-samples.mjs'

// Use Chromium's clock throughout. Match the affected row, including a fresh view after a tab switch.
export async function arm(page, event, expected, history = 0) {
  await page.evaluate(({ event, expected, history }) => {
    window.sample = undefined
    const original = pane(0)
    window.addEventListener(event, e => {
      const start = e.timeStamp
      const clock = { target: e.target.closest('.oa-terminal-screen')?.pane }
      window.clock = clock
      window.painted = (p, first, last, now) => {
        if (clock.target && p !== clock.target) return
        const buffer = p.buffer()
        if (event === 'pointerdown' && p === original) return
        const matched = typeof expected === 'string'
          ? p.rendered === expected
          : buffer.cursorX === expected.column && p.rendered.includes(expected.text)
        if (!matched || buffer.baseY < history ||
          first > buffer.cursorY || last < buffer.cursorY) return
        window.clock = undefined
        window.painted = undefined
        window.committed(time => {
          window.sample = {
            ms: time - start, firstWrite: clock.write - start, parsed: clock.parsed - start,
            draw: now - start, submit: time - now,
          }
        })
      }
    }, { capture: true, once: true })
  }, { event, expected, history })
}

export async function sample(page, name, i) {
  await page.waitForFunction(() => window.sample?.ms > 0, null, { polling: 20 })
  const value = await page.evaluate(() => window.sample)
  console.log(JSON.stringify({ sample: name, i: i + 1, ...value, ...load() }))
  return value.ms
}

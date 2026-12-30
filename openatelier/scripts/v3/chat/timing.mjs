/** Measure on an exclusive lane. The caller supplies the real gesture and a selector for its effect. */
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { cpus, platform, release } from 'node:os'

export function overhead(rows, method) {
  const matches = rows.filter(row => row.method === method)
  if (!matches.length) throw new Error('Missing timed operation')
  return matches.map(({ ms, nativeMs, events }) => {
    if (events.length !== 1 || !['result', 'error'].includes(events[0].kind) ||
        !Number.isFinite(nativeMs) || !Number.isFinite(ms) || nativeMs > ms) throw new Error('Invalid request interval')
    return ms - nativeMs
  })
}

/** Chromium tracing covers the whole browser. A mark made in the tested page's rAF identifies its renderer and layer tree. */
async function tracePage(page, run, cpu) {
  const session = await page.context().newCDPSession(page)
  const tag = 'oa-frame-' + crypto.randomUUID()
  const events = []
  const keep = new Set([tag, 'Paint', 'DrawFrame', 'BeginMainThreadFrame', 'ActivateLayerTree'])
  session.on('Tracing.dataCollected', ({ value }) => {
    for (const event of value) if (keep.has(event.name)) events.push(event)
  })
  let tracing = false
  try {
    const { frameTree } = await session.send('Page.getFrameTree')
    if (cpu) await session.send('Emulation.setCPUThrottlingRate', { rate: cpu })
    await session.send('Tracing.start', {
      categories: 'devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing',
    })
    tracing = true
    const result = await run(tag)
    const complete = new Promise(resolve => session.once('Tracing.tracingComplete', resolve))
    await session.send('Tracing.end')
    const { dataLossOccurred } = await complete
    tracing = false
    events.sort((a, b) => a.ts - b.ts)
    const marker = events.findLast(event => event.name === tag)
    if (!marker || dataLossOccurred) throw new Error('Missing target frame evidence')
    const local = events.filter(event => event.pid === marker.pid)
    const begin = local.findLast(event => event.name === 'BeginMainThreadFrame' &&
      event.tid === marker.tid && event.ts <= marker.ts)
    const layer = begin?.args.layerTreeId
    if (layer === undefined) throw new Error('Missing target layer')
    const paints = local.filter(event => event.name === 'Paint' && event.args.data?.frame === frameTree.frame.id)
    const draws = local.filter(event => event.name === 'DrawFrame' && event.args.layerTreeId === layer)
    const activation = local.find(event => event.name === 'ActivateLayerTree' && event.ts >= marker.ts &&
      event.args.layerTreeId === layer && event.args.frameId === begin.args.data.frameId)
    return { result, marker, draws, paints, frameId: frameTree.frame.id, layer, begin, activation }
  } finally {
    if (tracing) await session.send('Tracing.end').catch(() => {})
    if (cpu) await session.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {})
    await session.detach()
  }
}

/** Start at the trusted gesture, then identify the first submitted frame with the requested visible content. */
export async function visible(page, { selector, text, event = 'keydown', key, screenshot, onFrame, timeout = 10000 }, act) {
  const trace = await tracePage(page, async tag => {
    await page.evaluate(({ selector, text, event, key, timeout, tag }) => {
      function* targets(root) {
        yield* root.querySelectorAll(selector)
        for (const host of root.querySelectorAll('*')) {
          if (host.shadowRoot) yield* targets(host.shadowRoot)
        }
      }
      function shown() {
        for (const element of targets(document)) {
          const area = visible(element)
          if (area) return area
        }
        return false
      }
      function parent(element) {
        return element.assignedSlot ?? element.parentElement ?? element.getRootNode().host
      }
      // Intersect the text fragment, not the possibly much larger container, with each scrollport.
      function exposed(element, rect) {
        let left = Math.max(0, rect.left)
        let top = Math.max(0, rect.top)
        let right = Math.min(innerWidth, rect.right)
        let bottom = Math.min(innerHeight, rect.bottom)
        for (let node = element; node; node = parent(node)) {
          // When the root overflow is visible, the body's overflow applies to the viewport.
          if (node === document.body && getComputedStyle(document.documentElement).overflow === 'visible') continue
          const { overflowX, overflowY } = getComputedStyle(node)
          if (overflowX === 'visible' && overflowY === 'visible') continue
          const box = node.getBoundingClientRect()
          const sx = node.offsetWidth ? box.width / node.offsetWidth : 1
          const sy = node.offsetHeight ? box.height / node.offsetHeight : 1
          if (overflowX !== 'visible') {
            const x = box.left + node.clientLeft * sx
            left = Math.max(left, x)
            right = Math.min(right, x + node.clientWidth * sx)
          }
          if (overflowY !== 'visible') {
            const y = box.top + node.clientTop * sy
            top = Math.max(top, y)
            bottom = Math.min(bottom, y + node.clientHeight * sy)
          }
        }
        if (left >= right || top >= bottom || left !== rect.left || top !== rect.top ||
            right !== rect.right || bottom !== rect.bottom) return false
        const hit = element.getRootNode().elementFromPoint((left + right) / 2, (top + bottom) / 2)
        return element.contains(hit) && { left, top, right, bottom }
      }
      function visible(element) {
        const checks = { opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }
        if (text && !element.textContent.includes(text)) return false
        if (!element.checkVisibility(checks)) return false
        if (!text) return exposed(element, element.getBoundingClientRect())
        const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        const range = document.createRange()
        // Text may span inline elements, or occur multiple times in the same message.
        const content = element.textContent
        const parts = []
        let offset = 0
        for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
          parts.push({ node, offset })
          offset += node.length
        }
        matches: for (let start = content.indexOf(text); start !== -1; start = content.indexOf(text, start + 1)) {
          const fragments = []
          for (const { node, offset } of parts) {
            const from = Math.max(0, start - offset)
            const to = Math.min(node.length, start + text.length - offset)
            if (from >= to) continue
            if (!node.parentElement.checkVisibility(checks)) continue matches
            range.setStart(node, from)
            range.setEnd(node, to)
            const rects = range.getClientRects()
            if (!rects.length) continue matches
            for (const rect of rects) {
              const area = exposed(node.parentElement, rect)
              if (!area) continue matches
              fragments.push(area)
            }
          }
          if (fragments.length) return {
            left: Math.min(...fragments.map(rect => rect.left)), top: Math.min(...fragments.map(rect => rect.top)),
            right: Math.max(...fragments.map(rect => rect.right)), bottom: Math.max(...fragments.map(rect => rect.bottom)),
            fragments,
          }
        }
        return false
      }
      if (shown()) throw new Error('Target already visible')
      globalThis.__oaVisible = new Promise(resolve => {
        const timer = setTimeout(() => finish(null), timeout)
        let frame
        function finish(value) {
          removeEventListener(event, begin, true)
          clearTimeout(timer)
          cancelAnimationFrame(frame)
          resolve(value)
        }
        function begin(input) {
          if (!input.isTrusted || (key && key !== input.key)) return
          removeEventListener(event, begin, true)
          if (shown()) return finish('early')
          const start = input.timeStamp
          function sample() {
            const area = shown()
            if (!area) {
              frame = requestAnimationFrame(sample)
              return
            }
            const mark = performance.mark(tag)
            performance.clearMarks(tag)
            frame = requestAnimationFrame(() => {
              if (shown()) finish({ area, elapsed: mark.startTime - start })
              else sample()
            })
          }
          frame = requestAnimationFrame(sample)
        }
        addEventListener(event, begin, true)
      })
    }, { selector, text, event, key, timeout, tag })
    await act()
    const result = await page.evaluate(() => globalThis.__oaVisible)
    if (result === 'early') throw new Error('Target already visible at input')
    if (!result) throw new Error('Missing trusted input or visible result')
    if (screenshot) await page.screenshot({ path: screenshot })
    return result
  })
  const { marker, draws, result, frameId, layer, begin } = trace
  const draw = trace.activation && draws.find(event => event.ts >= trace.activation.ts)
  if (!draw) throw new Error('Missing draw for visible target')
  const ms = result.elapsed + (draw.ts - marker.ts) / 1000
  onFrame?.({ frameId, layer, renderer: marker.pid, area: result.area, markUs: marker.ts,
    mainFrame: begin.args.data.frameId, activatedUs: trace.activation.ts, drawUs: draw.ts, sequence: draw.args.frameSeqId, ms })
  return ms
}

/** Keep both the main-thread frame intervals and Chromium's actual drawing trace. */
export async function frames(page, act, { cpu = 1 } = {}) {
  const trace = await tracePage(page, async tag => {
    await page.evaluate(tag => new Promise(resolve => {
      const ticks = globalThis.__oaTicks = []
      function tick(time) {
        ticks.push(time)
        if (ticks.length === 1) {
          performance.mark(tag)
          performance.clearMarks(tag)
          resolve()
        }
        if (globalThis.__oaTicks) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }), tag)
    try {
      await act()
      return await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        resolve(globalThis.__oaTicks)
        delete globalThis.__oaTicks
      }))))
    } finally {
      await page.evaluate(() => { delete globalThis.__oaTicks }).catch(() => {})
    }
  }, cpu)
  const { marker, result: ticks, frameId, layer } = trace
  const draws = trace.draws.filter(event => event.ts >= marker.ts)
  const paints = trace.paints.filter(event => event.ts >= marker.ts).map(event => event.ts / 1000)
  if (ticks.length < 2 || draws.length < 2 || !paints.length) throw new Error('Missing frames or paint evidence')
  const intervals = times => times.slice(1).map((time, index) => time - times[index])
  return { raf: intervals(ticks), draw: intervals(draws.map(event => event.ts / 1000)), paints, frameId, layer,
    renderer: marker.pid, sequences: draws.map(event => event.args.frameSeqId) }
}

export function summarize(samples, kind = 'wait') {
  if (!['wait', 'frames'].includes(kind) || !samples.length || (kind === 'wait' && samples.length !== 100) ||
      samples.some(ms => !Number.isFinite(ms) || ms < 0)) throw new Error('Incomplete measurements')
  const sorted = samples.toSorted((a, b) => a - b)
  const max = sorted.at(-1)
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]
  return { samples, count: samples.length, max, p95, criterion: kind === 'frames' ? max : p95 }
}

export async function measure(run, warmup = 5) {
  for (let i = 0; i < warmup; i++) await run(i, true)
  const samples = []
  for (let i = 0; i < 100; i++) samples.push(await run(i, false))
  return summarize(samples)
}

export function report(path, conditions, results) {
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim()
  const system = { platform: platform(), release: release(), cpu: cpus()[0].model, node: process.version }
  writeFileSync(path, JSON.stringify({ sha, system, conditions, results }) + '\n', { mode: 0o600, flag: 'wx' })
}

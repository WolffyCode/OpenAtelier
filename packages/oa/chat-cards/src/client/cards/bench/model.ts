/** Compare medians without treating measurement noise as a change. */
import { fieldsOf, lineOf, listOf, numberOf } from '../../model/fields.ts'
import { readJson } from '../../model/json.ts'
import type { CommandRun } from '../../../contract.ts'

function sample(raw: unknown) {
  const values = Array.isArray(raw) ? listOf(raw) : [raw]
  const runs = values.flatMap(v => typeof v === 'number' && v >= 0 && numberOf(v) !== undefined ? [v] : [])
  if (!runs.length || runs.length !== values.length) return undefined
  const sorted = runs.toSorted((a,b) => a-b)
  const middle = Math.floor(runs.length / 2)
  const value = ((sorted[middle] ?? 0) + (sorted[Math.floor((runs.length - 1) / 2)] ?? 0)) / 2
  return { runs, value, spread: Math.max(...runs) - Math.min(...runs) }
}

function metrics(items: readonly unknown[]) {
  return items.slice(0, 64).flatMap((item) => {
    const f = fieldsOf(item)
    const name = lineOf(f.name)
    const unit = lineOf(f.unit)
    const before = sample(f.before)
    const after = sample(f.after)
    if (!name || !unit || !before || !after) return []
    const delta = after.value - before.value
    const spread = Math.max(before.spread, after.spread)
    const repeated = before.runs.length > 1 || after.runs.length > 1
    const flat = delta === 0 || (repeated ? Math.abs(delta) <= spread : Math.abs(delta) < before.value * 0.03)
    const worse = !flat && (delta > 0) !== (f.better === 'higher')
    const large = Math.max(before.value, after.value)
    const small = Math.min(before.value, after.value)
    const ratio = small > 0 && large / small >= 2
    let change = String(Math.round(100 * Math.abs(delta) / before.value)) + '%'
    if (ratio) change = String(Math.round(10 * large / small) / 10) + '×'
    if (!before.value) change = '+' + String(after.value) + unit
    return [{ name, unit, before, after, flat, worse, change, why: lineOf(f.why), rising: delta > 0 }]
  }).sort((a,b) => Number(b.worse) - Number(a.worse) || Number(a.flat) - Number(b.flat))
}

/** Measured values with their individual trials. */
export type Metrics = ReturnType<typeof metrics>

/** Read a completed comparison. @param text - JSON. @param growing - incomplete fence. @returns measurements or nothing. */
export function readBench(text: string, growing: boolean): Metrics | undefined {
  const raw = readJson(text, growing)
  const result = metrics(listOf(fieldsOf(raw).items ?? raw))
  return result.length ? result : undefined
}

/** Compare two hyperfine runs. @param run - recorded process. @returns medians in seconds. */
export function hyperfine(run: CommandRun): Metrics | undefined {
  if (run.isCut || !run.lines?.some(l => l.words[0] === 'hyperfine')) return undefined
  const results = listOf(fieldsOf(readJson(run.output, false)).results).map(fieldsOf)
  const first = results[0]
  if (!first) return undefined
  const result = metrics(results.slice(1).map(r => ({
    name: r.command, unit: 's', before: first.times ?? first.median, after: r.times ?? r.median,
  })))
  return result.length ? result : undefined
}

/** Find the exact output path requested by hyperfine.
 * @param run - recorded tool call.
 * @returns project path for the host to check.
 */
export function benchmarkFile(run: CommandRun): string | undefined {
  const cmd = run.lines?.find(entry => entry.words[0] === 'hyperfine')
  if (!cmd) return undefined
  const index = cmd.words.findIndex(word => word === '--export-json' || word.startsWith('--export-json='))
  if (index === -1) return undefined
  const file = cmd.words[index]?.split('=')[1] ?? cmd.words[index+1]
  if (!file || file.startsWith('-')) return undefined
  return cmd.directory && !file.startsWith('/') ? `${cmd.directory}/${file}` : file
}

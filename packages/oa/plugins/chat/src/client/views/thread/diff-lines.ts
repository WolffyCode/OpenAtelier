/** Line changes of an edit, from its patch when there is one and otherwise from the text before and after. */
import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'

export type EditDetail = Extract<ToolCallTimelineItem['detail'], { type: 'edit' }>
/** A `gap` stands for lines that are left out, `file` names one of several files. */
export interface DiffLine { kind: 'added' | 'removed' | 'same' | 'gap' | 'file' | 'note'; text: string }

const contextLines = 3
/** The search takes the square of this. Texts further apart are shown as one replaced by the other. */
const maxEdits = 256

const split = (text: string) => text ? text.replaceAll('\r\n', '\n').split('\n') : []

/** Myers' shortest edit script, walked back from the end. */
function changes(before: readonly string[], after: readonly string[]): DiffLine[] {
  const replaced = () => [
    ...before.map((text): DiffLine => ({ kind: 'removed', text })), ...after.map((text): DiffLine => ({ kind: 'added', text })),
  ]
  if (!before.length || !after.length) return replaced()
  const reach = new Map([[1, 0]])
  const steps: Map<number, number>[] = []
  const isDown = (step: Map<number, number>, k: number, edits: number) =>
    k === -edits || (k !== edits && step.get(k - 1)! < step.get(k + 1)!)
  for (let edits = 0; ; edits++) {
    if (edits > maxEdits) return replaced()
    steps.push(new Map(reach))
    let isFound = false
    for (let k = -edits; k <= edits && !isFound; k += 2) {
      let x = isDown(reach, k, edits) ? reach.get(k + 1)! : reach.get(k - 1)! + 1
      while (x < before.length && x - k < after.length && before[x] === after[x - k]) x++
      reach.set(k, x)
      isFound = x >= before.length && x - k >= after.length
    }
    if (isFound) break
  }
  const lines: DiffLine[] = []
  let x = before.length
  let y = after.length
  for (let edits = steps.length - 1; edits >= 0; edits--) {
    const step = steps[edits]!
    const k = x - y
    const down = isDown(step, k, edits)
    const from = edits ? step.get(down ? k + 1 : k - 1)! : 0
    const fromY = edits ? from - (down ? k + 1 : k - 1) : 0
    while (x > from && y > fromY) {
      lines.push({ kind: 'same', text: before[--x]! })
      y--
    }
    if (!edits) break
    if (down) lines.push({ kind: 'added', text: after[--y]! })
    else lines.push({ kind: 'removed', text: before[--x]! })
  }
  return lines.reverse()
}

/** Within one change, what went comes before what took its place. */
function grouped(lines: readonly DiffLine[]) {
  const result: DiffLine[] = []
  let arrived: DiffLine[] = []
  for (const line of lines) {
    if (line.kind === 'added') {
      arrived.push(line)
      continue
    }
    if (line.kind === 'same') {
      result.push(...arrived)
      arrived = []
    }
    result.push(line)
  }
  return [...result, ...arrived]
}

/** Only the unchanged lines next to a change stay. */
function compact(lines: readonly DiffLine[]) {
  const result: DiffLine[] = []
  let start = 0
  while (start < lines.length) {
    if (lines[start]!.kind !== 'same') {
      result.push(lines[start++]!)
      continue
    }
    let end = start
    while (lines[end]?.kind === 'same') end++
    const before = start ? contextLines : 0
    const after = end < lines.length ? contextLines : 0
    if (end - start <= before + after) result.push(...lines.slice(start, end))
    else {
      result.push(...lines.slice(start, start + before))
      if (before && after) result.push({ kind: 'gap', text: '' })
      result.push(...lines.slice(end - after, end))
    }
    start = end
  }
  return result
}

function between(before: readonly string[], after: readonly string[]) {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  if (start === before.length && start === after.length) return []
  let end = 0
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end++
  const same = (lines: readonly string[]) => lines.map((text): DiffLine => ({ kind: 'same', text }))
  return compact([
    ...same(before.slice(0, start)),
    ...grouped(changes(before.slice(start, before.length - end), after.slice(start, after.length - end))),
    ...same(before.slice(before.length - end)),
  ])
}

const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/
const header = /^(diff --git |index |--- |\+\+\+ |(new|deleted) file mode |old mode |new mode |similarity index |rename )/

/** Counting the lines of a hunk tells its end, so a removed `-- comment` is not taken for the header of a file. */
function patched(patch: string) {
  const lines = split(patch)
  if (lines.at(-1) === '') lines.pop()
  const isMany = lines.filter(line => line.startsWith('diff --git ')).length > 1
  const result: DiffLine[] = []
  let before = 0
  let after = 0
  for (const line of lines) {
    const isInside = before > 0 || after > 0
    if (!isInside && line.startsWith('@@')) {
      const counts = hunk.exec(line)
      // Some patches leave the numbers out. Those run on to the next file.
      before = counts ? Number(counts[1] ?? 1) : Infinity
      after = counts ? Number(counts[2] ?? 1) : Infinity
      if (result.length && result.at(-1)!.kind !== 'file') result.push({ kind: 'gap', text: '' })
      continue
    }
    if (before === Infinity && line.startsWith('@@')) {
      result.push({ kind: 'gap', text: '' })
      continue
    }
    if (line.startsWith('diff --git ') && (!isInside || before === Infinity)) {
      before = after = 0
      if (isMany) result.push({ kind: 'file', text: line.slice(line.lastIndexOf(' b/') + 3) })
      continue
    }
    if (!isInside && header.test(line)) continue
    const text = line.slice(1)
    switch (line[0]) {
      case '+':
        after--
        result.push({ kind: 'added', text })
        break
      case '-':
        before--
        result.push({ kind: 'removed', text })
        break
      case '\\':
        result.push({ kind: 'note', text: line })
        break
      default:
        before--
        after--
        result.push({ kind: 'same', text })
    }
  }
  return result
}

export function diffLines({ unifiedDiff, oldString = '', newString = '' }: EditDetail): readonly DiffLine[] {
  return unifiedDiff ? patched(unifiedDiff) : between(split(oldString), split(newString))
}

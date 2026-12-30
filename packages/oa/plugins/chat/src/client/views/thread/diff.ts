import { codeBox } from './code-box.ts'
import { diffLines, type DiffLine, type EditDetail } from './diff-lines.ts'

const marks: Partial<Record<DiffLine['kind'], string>> = { added: '+ ', removed: '- ', same: '  ' }

/** The changes of one edit, for a finished tool call and for one that waits to be allowed. */
export function diffView(detail: EditDetail) {
  const changes = diffLines(detail)
  const lines = changes.map(({ kind, text }) => ({ kind, text: kind === 'gap' ? '⋯' : text, mark: marks[kind] ?? '' }))
  const source = detail.unifiedDiff || lines.map(({ mark, text }) => mark + text).join('\n')
  return codeBox(detail.filePath, lines.length ? lines : [{ kind: 'note', text: '没有改动' }], source)
}

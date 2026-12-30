import { agentMessage } from './agent-message.ts'
import { compaction } from './compaction.ts'
import { assistant } from './assistant.ts'
import type { ChatRow } from '../rows.ts'
import { fold } from './fold.ts'
import { tool } from './tool.ts'
import { reasoning } from './reasoning.ts'
import type { RowContext, RowView } from './types.ts'
import { codeBox } from '../code-box.ts'

export { detailStyles } from './styles.ts'

/** Preserve new record types without serializing payloads in the scrolling path. */
export function raw(row: ChatRow): RowView {
  let current = row.item
  const panel = fold('file-text', (body) => {
    const text = JSON.stringify(current, null, 2)
    const lines = text.split('\n').map(text => ({ text, kind: '' }))
    body.replaceChildren(codeBox(current.type, lines, text))
  })
  function update({ item }: ChatRow) {
    current = item
    panel.update(item.type, '')
  }
  update(row)
  return { node: panel.node, update }
}

export function drawRow(row: ChatRow, context: RowContext): RowView {
  if (row.item.type === 'assistant_message') return assistant(row, context)
  if (row.item.type === 'compaction') return compaction(row)
  if (row.item.type === 'tool_call') {
    if (row.item.agentMessage?.event === 'message') return agentMessage(row, context)
    return tool(row.item, context)
  }
  if (row.item.type === 'reasoning') return reasoning(row)
  return raw(row)
}

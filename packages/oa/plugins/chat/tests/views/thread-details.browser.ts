import type { AgentTimelineItem } from '@openatelier/contracts-backend'
import { drawRow, detailStyles } from '../../src/client/views/thread/details/index.ts'
import type { RowContext } from '../../src/client/views/thread/details/types.ts'
import { styles } from '../../src/client/views/styles.ts'
import { entry } from '../model/entries.ts'

const record = (item: AgentTimelineItem) => ({ ...entry(1, item), id: 'one/1' })

export function show(item: AgentTimelineItem, width = 440, context: RowContext = { actions: undefined }) {
  const host = document.createElement('div')
  host.style.cssText = 'width:' + width + 'px;height:540px;background:#282c34'
  const shadow = host.attachShadow({ mode: 'open' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styles + detailStyles)
  shadow.adoptedStyleSheets = [sheet]
  const view = drawRow(record(item), context)
  shadow.append(view.node)
  document.body.replaceChildren(host)
  return { node: view.node, update: (next: AgentTimelineItem) => view.update(record(next)) }
}

/** Actions that note what they were asked to open. */
export function opening(opened: unknown[], only?: 'url' | 'file'): RowContext {
  const note = (...args: unknown[]) => {
    opened.push(args)
    return String(args[0]).includes('gone') ? Promise.reject(new Error('文件不在了')) : Promise.resolve()
  }
  return { actions: { ...(only !== 'file' && { openUrl: note }), ...(only !== 'url' && { openFile: note }) } as RowContext['actions'] }
}

export function command(output?: string, exitCode?: number | null, command = 'pnpm test'): Extract<AgentTimelineItem, { type: 'tool_call' }> {
  return {
    type: 'tool_call', callId: 'c', name: 'Bash', status: 'running', error: null,
    detail: { type: 'shell', command, cwd: '/example', output, exitCode },
  }
}

/** A giant command result must not be parsed to paint its collapsed row. */
export function measure(output: string, count: number) {
  const row = record(command(output))
  const start = performance.now()
  for (let i = 0; i < count; i++) drawRow(row, { actions: undefined })
  return (performance.now() - start) / count
}

export function tool(detail: Extract<AgentTimelineItem, { type: 'tool_call' }>['detail'],
  state: Partial<Pick<Extract<AgentTimelineItem, { type: 'tool_call' }>, 'status' | 'error'>> = {}): AgentTimelineItem {
  return { type: 'tool_call', callId: 'c', name: '工具', status: 'completed', error: null, detail, ...state } as AgentTimelineItem
}

// @vitest-environment jsdom
/** Words of a Tool row nobody opened, found and shown by a find. */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ToolCallBlock, ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import { zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { findInFolded } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { ProgramCallRow } from '../src/client/tool/components/ProgramCallRow.tsx'
import { QuestionToolRow } from '../src/client/tool/components/QuestionToolRow.tsx'
import { BashRow } from '../src/client/tool/toolviews/bash-sample.tsx'
import { GenericToolCard, type GenericToolCardProps } from '../src/client/tool/toolviews/GenericToolCard.tsx'

const t: GenericToolCardProps['t'] = makeTranslate(zh, commonZh)

afterEach(() => {
  act(() => { findInFolded(document.body, '') })
  cleanup()
})

const settled = (name: string, args: object, text: string, subCalls: readonly ToolCallBlock[] = []): ToolResultNode => {
  const argsRaw = JSON.stringify(args)
  return {
    kind: 'tool-result', seq: 10, time: 2_000, callId: 'c1', name, args: PartialArguments.fromText(argsRaw), call: { name, argsRaw },
    callTime: 1_000, content: [{ type: 'text', text }], isError: false, subCalls,
  }
}
/** The word stands in the middle that a long output hides even in an open row, in two colors. */
const OUTPUT = Array.from({ length: 60 }, (_, index) => index === 30 ? 'the \u001B[31mNee\u001B[32mdle\u001B[0m' : `row ${String(index)}`).join('\n')

const generic = (block: ToolResultNode) => (
  <GenericToolCard getFileTriggerProps={() => ({})} useDisclosure={useDisclosure} phase="result" callId="c1" toolName={block.name}
    block={block} cwd="/w" openFile={vi.fn()} loadImage={vi.fn(async () => '')} t={t} />
)
const sessions = createSnapshotStore<SessionListState>({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {} })
const bash = (block: ToolResultNode) => (
  <BashRow {...{
    useDisclosure, phase: 'result', callId: 'c1', toolName: 'bash', block, openFile: vi.fn(), t, sessionId: 's1' as SessionId,
    useContextMenu: contextMenuHook(), resolveCommandMenu: () => undefined, useSessions: bindSnapshotSelector(sessions),
  } as Parameters<typeof BashRow>[0]} />
)

describe('a find in a row nobody opened', () => {
  it.each([
    ['a command, in the hidden middle of its colored output', () => bash(settled('bash', { command: 'ls', description: 'List' }, OUTPUT)), 'the needle'],
    ['a tool without a view of its own, in what it was given', () => generic(settled('deploy', { note: 'line one\nsay "needle"' }, 'ok')), '\\"needle\\"'],
    ['a tool without a view of its own, in what it returned', () => generic(settled('deploy', {}, 'one needle')), 'needle'],
    ['a written file', () => generic(settled('write', { file_path: 'a.ts', content: 'const needle = 1' }, 'done')), 'needle ='],
  ])('%s: puts its words on the page hidden, and opens at the match', (_name, row, words) => {
    const { container } = render(row())
    const header = container.querySelector('[data-disclosure-row]')!
    act(() => { findInFolded(container, 'missing') })
    expect(container.querySelector('[hidden]')).toBeNull()

    act(() => { findInFolded(container, words) })
    expect(container.textContent.toLowerCase()).toContain(words)
    expect(header.getAttribute('aria-expanded')).toBe('false')
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, node => /nee(?:dle)?/iu.test(node.textContent ?? '')
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)
    const place = walker.nextNode()!.parentElement!
    expect(place.closest('[hidden="until-found"]')).not.toBeNull()

    // Going to it twice opens it once.
    fireEvent(place, new Event('beforematch', { bubbles: true }))
    fireEvent(place, new Event('beforematch', { bubbles: true }))
    expect([header.getAttribute('aria-expanded'), place.isConnected, place.closest('[hidden]')]).toEqual(['true', true, null])

    fireEvent.click(header)
    act(() => { findInFolded(container, '') })
    expect(container.textContent.toLowerCase()).not.toContain(words)
  })

  it('finds what the calls inside a program returned', () => {
    const inner = settled('bash', { command: 'ls', description: 'List' }, OUTPUT)
    const block = settled('run_code', { code: 'await tools.bash({ command: "ls" })', description: 'List' }, 'done', [inner])
    const Row = () => {
      const { expanded, setExpanded, toggle } = useDisclosure()
      return (
        <ProgramCallRow toolName="run_code" block={block} expanded={expanded} collapsible onToggle={toggle}
          onOpen={() => { setExpanded(true) }} t={t}>
          {bash(inner)}
        </ProgramCallRow>
      )
    }
    const { container } = render(<Row />)
    act(() => { findInFolded(container, 'the needle') })
    const rows = [...container.querySelectorAll('[data-disclosure-row]')]
    expect(container.textContent).toContain('the Needle')
    const line = [...container.querySelectorAll('[data-terminal] div')].findLast(element => element.textContent === 'the Needle')!
    fireEvent(line, new Event('beforematch', { bubbles: true }))
    expect(rows.map(row => row.getAttribute('aria-expanded'))).toEqual(['true', 'true'])
    expect(line.closest('[hidden]')).toBeNull()
  })

  it('finds an answer to a question', () => {
    const { container, getByRole } = render(
      <QuestionToolRow useDisclosure={useDisclosure} t={t} summary="1" state="ok" openPanel={() => false} panelLabel="open"
        askQuestion={{ kind: 'answered', skippedLabel: '-', questions: [{ id: 'q', question: 'Which?', answers: ['the Needle'] }] }} />,
    )
    act(() => { findInFolded(container, 'needle') })
    const hidden = container.querySelector('[hidden="until-found"]')!
    expect(hidden.textContent).toContain('the Needle')
    fireEvent(hidden, new Event('beforematch', { bubbles: true }))
    expect(getByRole('button', { expanded: true })).toBeTruthy()
  })
})

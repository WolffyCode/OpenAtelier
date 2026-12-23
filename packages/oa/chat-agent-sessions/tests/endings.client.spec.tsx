// @vitest-environment jsdom
/** The one thing offered after a turn that failed or was cut off. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, SessionEntry } from '@openatelier/agent-contracts/public'
import { EndingActions, type EndingActionsProps } from '../src/client/endings/EndingActions.tsx'

const session = brandString<SessionId>('s1')
const entry = { agentId: 'claude', actions: ['fork'] } as unknown as SessionEntry
const own = { id: 'claude', capabilities: ['carry-in'] } as unknown as AgentEntry
const other = { id: 'codex', capabilities: ['carry-in'] } as unknown as AgentEntry

function drawn(code: string | undefined, { agents = [own, other], ending = null as number | null } = {}) {
  const act = vi.fn<EndingActionsProps['act']>(() => Promise.resolve())
  const props = {
    sessionId: session, seq: 7, code, act, t: (key: string) => key,
    useProjection: () => ending,
    useEntries: (select: (entries: ReadonlyMap<SessionId, SessionEntry>) => unknown) => select(new Map([[session, entry]])),
    useAgents: (select: (list: readonly AgentEntry[]) => unknown) => select(agents),
  } as unknown as EndingActionsProps
  render(<EndingActions {...props} />)
  return act
}

afterEach(cleanup)

it.each([
  ['timeout', 'again'], ['turn-failed', 'again'], ['usage-limit', 'another'], ['context-full', 'compact'],
])('offers what helps after %s', async (code, action) => {
  const act = drawn(code)
  fireEvent.click(screen.getByRole('button', { name: `ending.${action}` }))
  await waitFor(() => { expect(act).toHaveBeenCalledExactlyOnceWith(session, action) })
})

it('offers nothing that would not help: a refused key, or another agent where there is none', () => {
  drawn('key-refused')
  drawn('usage-limit', { agents: [own] })
  expect(screen.queryByRole('button')).toBeNull()
})

it('takes up a failed turn of DSH itself only where its record says it can be', () => {
  drawn('SERVER')
  expect(screen.queryByRole('button')).toBeNull()
  drawn('SERVER', { ending: 7 })
  expect(screen.getByRole('button', { name: 'ending.again' })).toBeTruthy()
})

/** A conversation's directories are asked about where a call is refused for what they bring. */
import type { ApprovalAnswer, ApprovalPresentationRequest } from '@deepseek-ai/dsh-client-ui-approval/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import { expect, it, vi } from 'vitest'
import { SessionTrust } from '../src/client/directory/trust.ts'
import { entryOf, hostId, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

const supplierId = brandString<SupplierId>('work')
const entry = entryOf(['add-directory'], { supplierId })

/** What the Host says of a directory the user has not trusted yet. */
const untrusted = (cwd: string) => succeeded({
  trusted: false, runs: [], plugins: [], widens: [], unreadable: [], shown: { agentId: entry.agentId, layers: [cwd], id: cwd },
})

/** The directories the Host was asked about, in turn. */
const asked = (trust: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }) =>
  trust.mock.calls.map(([query]) => (query as { readonly cwd: string }).cwd)

function setup() {
  const approve = vi.fn<(session: SessionId, request: ApprovalPresentationRequest) => Promise<ApprovalAnswer>>(
    () => Promise.resolve({ decision: 'allowed-once' }),
  )
  const { ctx, catalog } = scopeWith({ approvalRequests: { ask: approve } })
  const trust = new SessionTrust(ctx, () => entry, () => 'Agent', translate)
  return { trust, catalog, approve }
}

it('asks about the directory being added, not the conversation\'s own, and tries once more', async () => {
  const { trust, catalog, approve } = setup()
  catalog.trust.mockReturnValueOnce(untrusted('/more')).mockReturnValueOnce(succeeded({ trusted: true }))
  const call = vi.fn().mockReturnValueOnce(refused('oa/untrusted')).mockReturnValueOnce(succeeded(undefined))
  expect(await trust.retry(sessionId, call, '/more')).toEqual({ ok: true, value: undefined })
  expect(asked(catalog.trust)).toEqual(['/more', '/work'])
  expect(catalog.trust.mock.calls.map(([query]) => (query as { readonly supplierId?: string }).supplierId)).toEqual(['work', 'work'])
  expect(approve).toHaveBeenCalledOnce()
  expect(approve.mock.lastCall?.[1].location).toEqual({ label: 'Directory:', path: '/more' })
  expect(catalog.trustDirectory.mock.calls.map(([input]) => input)).toEqual([
    { hostId, cwd: '/more', shown: { agentId: entry.agentId, layers: ['/more'], id: '/more' } },
  ])
  expect(call).toHaveBeenCalledTimes(2)
})

it('asks about the conversation\'s own directory too where that is what is not trusted', async () => {
  const { trust, catalog, approve } = setup()
  catalog.trust.mockReturnValueOnce(succeeded({ trusted: true })).mockReturnValueOnce(untrusted('/work'))
  const call = vi.fn().mockReturnValueOnce(refused('oa/untrusted')).mockReturnValueOnce(succeeded(undefined))
  expect(await trust.retry(sessionId, call, '/more')).toEqual({ ok: true, value: undefined })
  expect(approve.mock.calls.map(([, request]) => request.location?.path)).toEqual(['/work'])
})

it('leaves it at the refusal when the user does not trust the directory being added', async () => {
  const { trust, catalog, approve } = setup()
  catalog.trust.mockReturnValueOnce(untrusted('/more'))
  approve.mockResolvedValueOnce({ decision: 'rejected' })
  const call = vi.fn().mockReturnValue(refused('oa/untrusted'))
  expect(await trust.retry(sessionId, call, '/more')).toMatchObject({ ok: false, error: { code: 'oa/untrusted' } })
  expect(approve.mock.calls.map(([, request]) => request.location?.path)).toEqual(['/more'])
  expect(asked(catalog.trust)).toEqual(['/more'])
  expect(catalog.trustDirectory).not.toHaveBeenCalled()
  expect(call).toHaveBeenCalledOnce()
})

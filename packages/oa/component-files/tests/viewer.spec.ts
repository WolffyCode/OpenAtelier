/** Someone a conversation is shared with changes nothing on the owner's disk: a red line of the product. */
import { Context } from '@deepseek-ai/cordis'
import RemoteAccessService from '@deepseek-ai/dsh-api-remote-access'
import type { RemoteAccessEndpoint } from '@deepseek-ai/dsh-api-remote-access/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { expect, it } from 'vitest'
import remote from '@openatelier/component-files/remote'
import { createViewerAccessPolicy, type ViewerAccessFacts } from '../../../experimental/liveshare/src/host/viewer-access-policy.ts'
import { shareViewerPrincipal } from '../../../experimental/liveshare/src/host/viewer-principal.ts'

/** A share that serves its reader with everything a share can give. */
const facts: ViewerAccessFacts = {
  share: () => ({ shareId: 'share', sessionIds: ['shared'], allowsFork: true, viewerAdmitted: true, stopped: false, sessionMode: 'write', viewerPluginAccess: 'none', viewerPlugins: [] }),
  viewerAdmitted: () => true,
  sourceConfined: () => true,
  forks: { find: () => undefined, listForShare: () => [], allowsPrompt: () => ({ ok: true }) },
  workspaces: () => [],
  offeredEndpoints: () => [],
}

it('refuses a share reader every change of a file tree, and what it tells of any file on the disk', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(TypertRegistry)
    await ctx.plugin(RemoteAccessService)
    ctx.remoteAccess.registerPolicy('share-viewer', createViewerAccessPolicy(facts))
    const principal = shareViewerPrincipal('share', { providerId: 'p', tenantId: 't', subjectId: 's' })
    const shared = { kind: 'session', id: brandString<SessionId>('shared') } as const
    const decide = (action: string, resource: typeof shared | { kind: 'global' }) =>
      ctx.remoteAccess.decide({ principal, action: action as RemoteAccessEndpoint, resources: [resource], args: { request: {} } }).kind
    // The share does serve its reader, so a refusal below is about the endpoint.
    expect([decide('session/list', { kind: 'global' }), decide('session/page', shared)]).toEqual(['allow', 'allow'])
    const endpoints = Object.keys(remote.methods)
    expect(endpoints.toSorted()).toEqual([
      ...['contents', 'create', 'offer', 'restore', 'transfer', 'trash', 'writePicture'].map(name => `fileChanges/${name}`),
      ...['describe', 'followGit', 'measure'].map(name => `fileFacts/${name}`),
    ])
    for (const endpoint of endpoints) {
      expect([endpoint, decide(endpoint, { kind: 'global' }), decide(endpoint, shared)]).toEqual([endpoint, 'deny', 'deny'])
    }
  } finally { await ctx.fiber.dispose() }
})

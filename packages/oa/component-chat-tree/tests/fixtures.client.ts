import { brandString } from '@deepseek-ai/dsh-brand'
/** Provider-independent, deterministic directory for the tree gallery and model tests. */
import {
  initialTreeState, type Catalog, type Id, type ProjectId, type TreeSession, type TreeState,
} from '@openatelier/chat-tree-model'

const project = brandString<ProjectId>('repo')
const id = (name: string) => brandString<Id>(name)
const idle = { failed: false, running: false, unread: false }

/** Include every relationship kind, shared ownership and a back edge.
 * @returns Fresh source data and the component's initial record.
 */
export function treeFixture(): { catalog: Catalog; state: TreeState } {
  const sessions: TreeSession[] = [
    'pinned', 'room', 'member', 'super', 'executor', 'child', 'grandchild', 'archived', 'unassigned', 'other', 'check',
  ].map((name, index) => ({
    id: id(name), title: name, kind: 'ordinary',
    project: name === 'unassigned' ? null : project,
    archived: name === 'archived', can: ['open', 'archive'], status: idle,
    cli: { id: 'deepseek', name: 'DeepSeek' }, lastPromptAt: 1_700_000_000_000 + index,
  }))
  for (const [index, session] of sessions.entries()) {
    switch (session.id as string) {
      case 'room': sessions[index] = { ...session, kind: 'groupChat' }; break
      case 'super': sessions[index] = { ...session, kind: 'super' }; break
      case 'child': sessions[index] = { ...session, status: { ...idle, running: true } }; break
      case 'check': sessions[index] = { ...session, title: 'Review', status: { ...idle, pending: 'approval' } }; break
      case 'member': sessions[index] = { ...session, status: { ...idle, unread: true } }; break
      case 'other': sessions[index] = { ...session, status: { ...idle, failed: true } }; break
      case 'archived': sessions[index] = { ...session, archivedAt: 1_700_000_001_000 }; break
    }
  }
  const catalog: Catalog = {
    projects: [{ id: project, path: '/repo', title: 'Repository', createdAt: 1_700_000_000_000, availability: 'ok', can: ['new'] }],
    sessions, open: [], pinnedSessionIds: [id('pinned')], archiveOrder: [id('archived')],
    searchLimit: 100, canPick: true, connection: { phase: 'ready' },
    edges: [
      { parent: id('room'), child: id('member'), order: 1, role: 'member', name: 'Owner' },
      { parent: id('super'), child: id('executor'), order: 1, role: 'ticket', ticketId: 'issue', title: 'Ship', done: false },
      { parent: id('member'), child: id('child'), order: 1, role: 'agent' },
      { parent: id('executor'), child: id('child'), order: 1, role: 'agent' },
      { parent: id('child'), child: id('grandchild'), order: 1, role: 'agent' },
      { parent: id('grandchild'), child: id('member'), order: 1, role: 'agent' },
      { parent: id('grandchild'), child: id('check'), order: 2, role: 'logical' },
    ],
  }
  return { catalog, state: { ...initialTreeState(), projects: [project] } }
}

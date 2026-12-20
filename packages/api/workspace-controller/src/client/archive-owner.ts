/** Archive inheritance for a single Session, independent of open views. */
import { SESSION_TREE_DEPTH_LIMIT, type SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceSnapshot } from './model.ts'

/**
 * Find the nearest explicit archive above a Session, excluding the Session itself.
 * @param id - Session being presented.
 * @param parentOf - Existing direct owner, absent at a root or a released link.
 * @param archived - Whether the ancestor has its own archive mark.
 * @returns The nearest marked ancestor within the Session ownership bound.
 */
export function nearestArchiveOwner<Key extends string>(
  id: Key,
  parentOf: (key: Key) => Key | undefined,
  archived: (key: Key) => boolean,
): Key | undefined {
  let parent = parentOf(id)
  for (let depth = 1; parent !== undefined && depth < SESSION_TREE_DEPTH_LIMIT; depth++) {
    if (parent === id) break
    if (archived(parent)) return parent
    parent = parentOf(parent)
  }
  return undefined
}

interface Source<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

interface OwnerRow {
  readonly origin?: string
  readonly parentId?: SessionId
  readonly title?: string
  readonly displayTitle: string
}

type Directory = { readonly byId: Readonly<Record<SessionId, OwnerRow>> }
type Membership = Pick<WorkspaceSnapshot, 'archivedSessionIds' | 'detached'>

/** The closest existing ancestor whose own archive mark prevents restoring a child. */
export interface WorkspaceArchiveOwner {
  readonly ownerSessionId: SessionId
  readonly ownerTitle: string | null
}

/**
 * Observe inherited archive status without retaining a Session or opening a tree.
 * @param workspaces - The Workspace list source.
 * @param sessions - The Session list source, including retained children.
 * @param sessionId - Session whose ancestors should be observed.
 * @returns A stable snapshot source. Each subscriber owns its unsubscribe function.
 */
export function workspaceArchiveOwner(
  workspaces: Source<Membership>,
  sessions: Source<Directory>,
  sessionId: SessionId,
): Source<WorkspaceArchiveOwner | null> {
  let cached: WorkspaceArchiveOwner | null = null
  let membership: Membership | undefined
  let archived = new Set<SessionId>()
  let detached = new Set<SessionId>()
  function getSnapshot(): WorkspaceArchiveOwner | null {
    const next = workspaces.getSnapshot()
    if (next !== membership) {
      membership = next
      archived = new Set(next.archivedSessionIds)
      detached = new Set(next.detached?.map(item => item.sessionId))
    }
    const { byId } = sessions.getSnapshot()
    const ownerSessionId = nearestArchiveOwner(sessionId, (id) => {
      const row = byId[id]
      if (row?.origin !== 'subagent' || detached.has(id)) return undefined
      return row.parentId && byId[row.parentId] ? row.parentId : undefined
    }, id => archived.has(id))
    if (ownerSessionId === undefined) {
      cached = null
      return null
    }
    const row = byId[ownerSessionId]
    const title = row?.origin === 'subagent' ? row.displayTitle : row?.title
    const ownerTitle = title?.trim() || null
    if (cached?.ownerSessionId !== ownerSessionId || cached.ownerTitle !== ownerTitle) {
      cached = { ownerSessionId, ownerTitle }
    }
    return cached
  }
  return {
    getSnapshot,
    subscribe(listener) {
      let previous = getSnapshot()
      const refresh = () => {
        const current = getSnapshot()
        if (current === previous) return
        previous = current
        listener()
      }
      const stopWorkspaces = workspaces.subscribe(refresh)
      const stopSessions = sessions.subscribe(refresh)
      return () => {
        stopSessions()
        stopWorkspaces()
      }
    },
  }
}

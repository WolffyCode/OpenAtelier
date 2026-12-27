/** Search results and pasted repository links use the same attachment identity. */
import { hasPlainPrototype } from '@deepseek-ai/dsh-util-values'
import type { AgentAttachment, SessionOutboundMessage } from '@openatelier/backend-contract'

type Resource = Extract<AgentAttachment, { type: 'forge_change_request' | 'forge_issue' }>
type SearchReply = Extract<SessionOutboundMessage, { type: 'forge.search.response' }>['payload']
type Kind = 'issue' | 'change_request'

interface Forge {
  search(request: { cwd: string; query: string; limit: number; kinds?: Kind[] }): Promise<SearchReply>
}

function reference(item: unknown): Resource[] {
  if (!hasPlainPrototype(item) || Array.isArray(item)) return []
  const { kind, number, title, url, state, labels, body, projectPath, forge = 'github', baseRefName, headRefName } = item
  if (kind !== 'change_request' && kind !== 'issue') return []
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return []
  if (typeof title !== 'string' || typeof url !== 'string' || typeof state !== 'string' || typeof forge !== 'string') return []
  if (!Array.isArray(labels) || !labels.every(label => typeof label === 'string')) return []
  if (body !== null && typeof body !== 'string') return []
  if (projectPath !== undefined && typeof projectPath !== 'string') return []
  if (baseRefName != null && typeof baseRefName !== 'string') return []
  if (headRefName != null && typeof headRefName !== 'string') return []
  const fields = { number, title, url, forge, ...body && { body }, ...projectPath && { projectPath } }
  if (kind === 'issue') return [{ ...fields, type: 'forge_issue', mimeType: 'application/paseo-forge-issue' }]
  const change: Resource = { ...fields, type: 'forge_change_request', mimeType: 'application/paseo-forge-change-request' }
  if (baseRefName) change.baseRefName = baseRefName
  if (headRefName) change.headRefName = headRefName
  return [change]
}

/**
 * @param forge - Search on the selected host.
 * @param cwd - Working directory of the draft.
 * @param query - Words, URL or item number.
 * @param kinds - Optional restriction to issues or change requests. Omit to search both.
 * @returns Sendable attachments with the host's authentication status and error intact.
 */
export async function searchForge(forge: Forge, cwd: string, query: string, kinds?: Kind[]) {
  const response = await forge.search({ cwd, query: query.trim(), limit: 20, ...kinds && { kinds } })
  const items = response.items.flatMap(reference)
  return { ...response, items }
}

const cloudRoutes = new Map([
  ['github.com', ['pull', 'issues']],
  ['gitlab.com', ['-/merge_requests', '-/issues']],
  ['codeberg.org', ['pulls', 'issues']],
  ['gitea.com', ['pulls', 'issues']],
])

function hostName(host: string): string {
  const name = host.toLowerCase().replace(/\.+$/u, '')
  return name === 'ssh.github.com' ? 'github.com' : name
}

function decoded(path: string): string | null {
  try {
    return decodeURIComponent(path)
  } catch (error) {
    if (error instanceof URIError) return null
    throw error
  }
}

function repository(remote: string) {
  const value = remote.trim()
  const scp = value.includes('://') ? null : /^[^@]+@([\w.-]+):(.+)$/u.exec(value)
  let host: string
  let path: string
  if (scp?.[1] && scp[2]) {
    host = scp[1]
    path = scp[2]
  } else {
    if (!URL.canParse(value)) return null
    const url = new URL(value)
    if (!['https:', 'http:', 'ssh:'].includes(url.protocol)) return null
    host = url.hostname
    path = decoded(url.pathname) ?? ''
  }
  const project = path.trim().replace(/^\/+|\/+$/gu, '').replace(/\.git$/u, '')
  if (!project) return null
  return { host: hostName(host), prefix: '/' + project.toLowerCase() + '/' }
}

function key(item: Pick<Resource, 'type' | 'number'>): string {
  return `${item.type}:${item.number}`
}

function linkedItems(text: string, remote: string) {
  const refs = new Map<string, number>()
  const repo = repository(remote)
  if (!repo) return refs
  const routes = cloudRoutes.get(repo.host)
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`\)\]]+/giu)) {
    const value = match[0].replace(/[.,;:!]+$/u, '')
    if (!URL.canParse(value)) continue
    const url = new URL(value)
    if (hostName(url.hostname) !== repo.host) continue
    const path = decoded(url.pathname)?.toLowerCase()
    if (!path?.startsWith(repo.prefix)) continue
    // Keep the composer's support for Chinese punctuation immediately after a pasted number.
    const parts = /^(pulls?|issues|-\/issues|-\/merge_requests)\/(\d+)(?:[\/，。！？、；：）】》」”’]|$)/u.exec(path.slice(repo.prefix.length))
    if (!parts?.[1] || (routes && !routes.includes(parts[1]))) continue
    const number = Number(parts[2])
    if (!Number.isSafeInteger(number) || number < 1) continue
    const type = parts[1].endsWith('issues') ? 'forge_issue' : 'forge_change_request'
    refs.set(key({ type, number }), number)
  }
  return refs
}

interface DraftLinks {
  readonly hostId: string
  readonly cwd: string
  readonly remote: string
  readonly text: string
  readonly attachments: readonly AgentAttachment[]
}

/** A single composer's link lookups. Removal suppresses automatic selection for the life of this draft. */
export class ForgeLinks {
  private readonly removed = new Set<string>()
  private current?: { hostId: string; cwd: string; signature: string }

  /** @param item - A reference the user removed, including one restored from the queue. */
  remove(item: Resource): void {
    this.removed.add(key(item))
  }

  /**
   * @param draft - Latest draft, after the remote for its working directory is known. Include edits that remove links.
   * @param forge - The selected host, or null while disconnected.
   * @returns New references in text order and failed lookups. An older response cannot modify a newer draft.
   */
  async resolve(draft: DraftLinks, forge: Forge | null) {
    const refs = linkedItems(draft.text, draft.remote)
    const before = this.current
    if (before?.cwd && draft.cwd && (before.hostId !== draft.hostId || before.cwd !== draft.cwd)) {
      for (const id of refs.keys()) this.removed.add(id)
    }
    const additions: Resource[] = []
    const problems: unknown[] = []
    for (const item of draft.attachments) {
      if (item.type === 'forge_issue' || item.type === 'forge_change_request') refs.delete(key(item))
    }
    for (const id of this.removed) refs.delete(id)
    const { hostId, cwd, remote } = draft
    const signature = JSON.stringify([hostId, cwd, remote, forge !== null, ...refs.keys()])
    if (before?.signature === signature) return { additions, problems }
    const lookup = { hostId, cwd, signature }
    this.current = lookup
    if (!forge || !cwd.trim() || !refs.size) return { additions, problems }
    const queries = new Map<number, ReturnType<typeof searchForge>>()
    for (const number of refs.values()) {
      if (!queries.has(number)) queries.set(number, searchForge(forge, draft.cwd, String(number)))
    }
    const numbers = [...queries.keys()]
    const replies = await Promise.allSettled(queries.values())
    if (this.current !== lookup) return { additions, problems }
    const found = new Map<string, Resource>()
    for (const [index, reply] of replies.entries()) {
      if (reply.status === 'rejected') {
        problems.push(reply.reason)
        continue
      }
      const { items, error, authState } = reply.value
      if (error || authState !== 'authenticated') problems.push({ error, authState })
      for (const item of items) {
        if (item.number === numbers[index]) found.set(key(item), item)
      }
    }
    for (const id of refs.keys()) {
      const item = found.get(id)
      if (item && !this.removed.has(id)) additions.push(item)
    }
    return { additions, problems }
  }
}

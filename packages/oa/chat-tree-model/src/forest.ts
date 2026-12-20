/** Stable ownership of conversation rows, independent of their display order. */
import { SESSION_TREE_DEPTH_LIMIT } from '@deepseek-ai/dsh-session/types'
import { required } from './required.ts'
import type { Edge, Id } from './types.ts'

type Child =
  | { type: 'session'; id: Id }
  | { type: 'reference'; target: Id }
  | { type: 'limit' }

interface Branch {
  id: Id
  owner?: Edge
  depth: number
  isCycleAnchor: boolean
  children: Child[]
}

/** Postorder allows status updates without rebuilding ownership. */
export interface Forest {
  readonly nodes: ReadonlyMap<Id, Branch>
  readonly roots: readonly Id[]
  readonly postorder: readonly Id[]
}

interface Vertex {
  links: Edge[]
  parents: Id[]
}

function identity(edge: Edge): string {
  if (edge.role === 'ticket') return 'ticket:' + edge.ticketId
  return 'session:' + edge.child
}

function compareEdges(left: Edge, right: Edge): number {
  if (left.order !== right.order) return left.order - right.order
  const first = identity(left)
  const second = identity(right)
  if (first === second) return 0
  return first < second ? -1 : 1
}

function indexRelations(ids: readonly Id[], edges: readonly Edge[]): Map<Id, Vertex> {
  const graph = new Map<Id, Vertex>()
  for (const id of ids) graph.set(id, { links: [], parents: [] })
  for (const edge of edges) {
    const child = graph.get(edge.child)
    const parent = graph.get(edge.parent)
    if (!child || !parent) continue
    child.parents.push(edge.parent)
    parent.links.push(edge)
  }
  for (const vertex of graph.values()) {
    if (vertex.links.length < 2) continue
    const seen = new Set<string>()
    vertex.links.sort(compareEdges)
    vertex.links = vertex.links.filter((edge) => {
      const key = identity(edge)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  return graph
}

// Only source components may supply a root. In particular an unseen tail at the depth limit is not a cycle anchor.
function rootsOf(graph: ReadonlyMap<Id, Vertex>): Id[] {
  const finished: Id[] = []
  const seen = new Set<Id>()
  const roots: Id[] = []
  for (const [id, vertex] of graph) {
    if (!vertex.parents.length) roots.push(id)
    if (seen.has(id)) continue
    const stack = [{ id, next: 0 }]
    seen.add(id)
    while (stack.length) {
      const frame = required(stack[stack.length - 1])
      const edge = required(graph.get(frame.id)).links[frame.next++]
      if (!edge) {
        finished.push(frame.id)
        stack.pop()
        continue
      }
      if (seen.has(edge.child)) continue
      seen.add(edge.child)
      stack.push({ id: edge.child, next: 0 })
    }
  }

  const component = new Map<Id, Id>()
  for (const id of finished.reverse()) {
    if (component.has(id)) continue
    component.set(id, id)
    const pending = [id]
    let anchor = id
    let hasIncoming = false
    while (pending.length) {
      const current = required(pending.pop())
      if (current < anchor) anchor = current
      for (const parent of required(graph.get(current)).parents) {
        if (component.get(parent) === id) continue
        if (component.has(parent)) {
          hasIncoming = true
          continue
        }
        pending.push(parent)
        component.set(parent, id)
      }
    }
    if (!hasIncoming && required(graph.get(anchor)).parents.length) roots.push(anchor)
  }
  return roots.sort()
}

/** Build a bounded forest without recursing on untrusted graph depth.
 * @param ids TreeSession identities available to the projection.
 * @param edges Direct relationships in the shared catalog.
 * @returns A single owner per reachable session, and references elsewhere.
 */
export function buildForest(ids: readonly Id[], edges: readonly Edge[]): Forest {
  const graph = indexRelations(ids, edges)
  const roots = rootsOf(graph)
  const nodes = new Map<Id, Branch>()
  const active = new Set<Id>()
  const postorder: Id[] = []
  const stack: { branch: Branch; next: number }[] = []
  function enter(branch: Branch): void {
    nodes.set(branch.id, branch)
    active.add(branch.id)
    stack.push({ branch, next: 0 })
  }
  for (const id of roots) {
    enter({ id, depth: 1, isCycleAnchor: required(graph.get(id)).parents.length > 0, children: [] })
    while (stack.length) {
      const frame = required(stack[stack.length - 1])
      const branch = frame.branch
      const links = required(graph.get(branch.id)).links
      const edge = links[frame.next++]
      if (!edge) {
        postorder.push(branch.id)
        active.delete(branch.id)
        stack.pop()
        continue
      }
      if (active.has(edge.child)) continue
      if (branch.depth === SESSION_TREE_DEPTH_LIMIT) {
        branch.children.push({ type: 'limit' })
        frame.next = links.length
        continue
      }
      if (nodes.has(edge.child)) {
        branch.children.push({ type: 'reference', target: edge.child })
      } else {
        branch.children.push({ type: 'session', id: edge.child })
        enter({ id: edge.child, depth: branch.depth + 1, owner: edge, children: [], isCycleAnchor: false })
      }
    }
  }
  return { nodes, roots, postorder }
}

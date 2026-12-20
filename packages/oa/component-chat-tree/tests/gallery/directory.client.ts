/** Explicit view snapshots for the draft's search, display and archive pages. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Common, Section, TreeKey, TreeModel, TreeRow, TreeSnapshot } from '@openatelier/chat-tree-model'
import { sessionId, type GalleryScene } from './scenes.client.ts'

const common = (key: string): Common => ({
  key: brandString<TreeKey>(key), depth: 1, quick: [], hits: [], containsActive: false,
  aggregate: { priority: 'done', descendants: 0, runningAgents: 0, running: false, truncated: false },
})

/** Build only the draft's visible rows. Commands and permissions are tested on the real model separately. */
export async function directoryExample(model: TreeModel, scene: GalleryScene): Promise<TreeModel> {
  const page = scene.page
  if (!page) return model
  if (page === 'context' || page === 'results' || page === 'noResults') {
    await model.dispatch({ type: 'invoke', key: 'tab', action: 'search' })
    await model.dispatch({ type: 'query', value: page === 'noResults' ? 'zzz' : '会话' })
    if (page === 'results') await model.dispatch({ type: 'move', direction: 'down' })
    return model
  }
  if (page === 'archive' || page === 'branchArchive') {
    await model.dispatch({ type: 'invoke', key: 'tab', action: 'showArchive' })
    if (page === 'branchArchive') return model
  }
  const { sessions, projects } = scene.catalog
  const acme = projects[0]
  if (!acme) throw new Error('Missing project')
  const rows: TreeRow[] = []
  const header = (section: Section, count: number) => {
    rows.push({ ...common(section), type: 'section', section, count, expanded: true })
  }
  const node = (index: number, values: Partial<Extract<TreeRow, { type: 'node' }>> = {}) => {
    const session = sessions[index]
    if (!session) throw new Error('Missing conversation')
    rows.push({ ...common('session:' + session.id), type: 'node', title: session.title, node: { session }, path: [],
      checked: false, opened: false, pinned: false, priority: 'done', ...values })
  }
  const base = model.getSnapshot()
  let snapshot: TreeSnapshot = { ...base, toolbar: ['new', 'showArchive', 'display', 'search'] }
  if (page === 'family' || page === 'ownArchive') {
    const separate = page === 'ownArchive'
    const parent = '补会话过期的测试'
    const root = { ...sessions[0]!, title: separate ? '找会话写入点' : parent }
    const owner = { id: root.id, title: root.title }
    const count = separate ? 4 : 5
    snapshot = { ...snapshot, archive: { count } }
    rows.push({ ...common('acme'), type: 'section', section: 'archive', project: acme.id, count })
    node(0, { title: root.title, node: { session: root }, path: separate ? [parent] : [], expanded: true, quick: ['restore', 'more'] })
    const child = (title: string, options: { deeper?: boolean; open?: boolean; codex?: boolean } = {}) => {
      const depth = options.deeper ? 3 : 2
      const session = { ...sessions[options.codex ? 1 : 0]!, id: sessionId(title), title, archived: false }
      const edge = { role: 'agent' as const, child: session.id, parent: options.deeper ? sessions[1]!.id : root.id, order: rows.length }
      node(0, { key: brandString<TreeKey>(title), title, node: { session, edge }, depth, quick: ['more'], restoreOwner: owner,
        ...options.open === undefined ? {} : { expanded: options.open, aggregate: { ...common(title).aggregate, descendants: 1 } } })
    }
    if (separate) child('列出写入的调用点')
    else {
      child('找会话写入点')
      child('审查员：看 diff', { codex: true, open: false })
      child('补过期用例')
      child('测试员：跑端到端', { open: true })
      child('整理失败用例', { deeper: true })
    }
    node(0, { key: brandString<TreeKey>('old'), quick: ['restore', 'more'],
      node: { session: { ...sessions[0]!, archivedAt: Date.now() - 3_600_000 } } })
    if (separate) for (const i of [1, 2]) node(i, { quick: ['restore', 'more'] })
  } else if (page === 'archive' || page === 'projectArchive' || page === 'emptyArchive') {
    const scoped = page === 'projectArchive'
    const count = scoped ? 3 : sessions.length
    snapshot = { ...snapshot, archive: { count, ...scoped ? { project: acme.id } : {} } }
    if (count === 0) rows.push({ ...common('empty'), type: 'emptyArchive' })
    else {
      rows.push({ ...common('acme'), type: 'section', section: 'archive', project: acme.id, count: 3 })
      for (const i of [0, 1, 2]) node(i, { quick: ['restore', 'more'] })
      if (!scoped) {
        rows.push({ ...common('loose'), type: 'section', section: 'archive', project: null, count: 2 })
        node(3, { quick: ['restore', 'more'] })
        rows.push({ ...common('load'), type: 'loadArchive', count: 1 })
      }
    }
  } else {
    const manual = page === 'manual'
    if (page === 'status') {
      header('pins', 1)
      node(0, { pinned: true, priority: 'unread', time: sessions[0]!.lastPromptAt! })
      for (const [i, priority] of [[2, 'attention'], [3, 'failed'], [4, 'unread'], [1, 'running'], [5, 'done']] as const) {
        header(priority, priority === 'done' ? 2 : 1)
        node(i, { priority, time: sessions[i]!.lastPromptAt! })
      }
      node(6, { time: sessions[6]!.lastPromptAt! })
    } else {
      header('pins', 1)
      node(0, { pinned: true, priority: 'unread', time: sessions[0]!.lastPromptAt! })
      header('projects', 1)
      rows.push({ ...common('acme'), type: 'project', project: acme, expanded: true, unread: 0, archived: 0, archivable: 0 })
      node(1, { priority: 'running', time: sessions[1]!.lastPromptAt! })
      if (manual) node(3, { priority: 'failed', time: sessions[3]!.lastPromptAt! })
      node(2, { priority: 'attention', time: sessions[2]!.lastPromptAt! })
      if (manual) node(4, { priority: 'unread', time: sessions[4]!.lastPromptAt! })
      node(5, { time: sessions[5]!.lastPromptAt! })
    }
  }
  snapshot = { ...snapshot, rowCount: rows.length }
  return {
    ...model,
    getSnapshot: () => snapshot,
    detail: (key) => {
      const row = rows.find(item => item.key === key)
      if (row) return { row, unknown: [], children: [], members: [], ...row.type === 'node' && row.restoreOwner && { restoreOwner: row.restoreOwner } }
      return undefined
    },
    rows: (from, to) => rows.slice(from, to),
    indexOf: key => rows.findIndex(row => row.key === key),
    rowInfo: (index) => {
      const row = rows[index]
      if (!row) return undefined
      const underProject = row.type === 'node' && !row.pinned && (snapshot.search !== null || page === 'display' || page === 'manual')
      return { key: row.key, type: row.type, underProject }
    },
  }
}

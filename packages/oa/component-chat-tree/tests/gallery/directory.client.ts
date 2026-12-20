/** Explicit view snapshots for the draft's search, display and archive pages. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Common, MenuGroup, MenuItem, MenuTarget, Section, TreeKey, TreeModel, TreeRow, TreeSnapshot } from '@openatelier/chat-tree-model'
import type { GalleryScene } from './scenes.client.ts'

const common = (key: string): Common => ({
  key: brandString<TreeKey>(key), depth: 1, quick: [], hits: [], containsActive: false,
  aggregate: { priority: 'done', descendants: 0, runningAgents: 0, running: false, truncated: false },
})

const option = (name: NonNullable<MenuItem['option']>, checked?: boolean, items?: MenuItem[]): MenuItem => ({
  action: 'preferences', option: name, disabled: false,
  ...checked === undefined ? {} : { checked },
  ...items ? { items } : {},
})

/** Build only the draft's visible rows. Commands and permissions are tested on the real model separately. */
export function directoryExample(model: TreeModel, scene: GalleryScene): TreeModel {
  const page = scene.page
  if (!page) return model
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
    rows.push({ ...common(session.id), type: 'node', title: session.title, node: { session }, path: [],
      checked: false, opened: false, pinned: false, priority: 'done', ...values })
  }
  const base = model.getSnapshot()
  let snapshot: TreeSnapshot = { ...base, toolbar: ['new', 'showArchive', 'display', 'search'] }
  let menu: MenuGroup[] = []
  const menus = new Map<MenuTarget, MenuGroup[]>()
  if (page === 'family' || page === 'ownArchive' || page === 'branchArchive') {
    const separate = page === 'ownArchive'
    const branch = page === 'branchArchive'
    const parent = '补会话过期的测试'
    const root = { ...sessions[0]!, title: separate ? '找会话写入点' : parent }
    const owner = { id: root.id, title: root.title }
    const count = separate ? 4 : 5
    snapshot = { ...snapshot, archive: { count } }
    rows.push({ ...common('acme'), type: 'section', section: 'archive', project: acme.id, count })
    node(0, { title: root.title, node: { session: root }, path: separate ? [parent] : [], expanded: true, quick: ['restore', 'more'] })
    const child = (title: string, options: { deeper?: boolean; own?: boolean; open?: boolean; codex?: boolean } = {}) => {
      const depth = options.deeper ? 3 : 2
      const session = { ...sessions[options.codex ? 1 : 0]!, id: brandString<typeof root.id>(title), title, archived: options.own ?? false }
      const edge = { role: 'agent' as const, child: session.id, parent: options.deeper ? sessions[1]!.id : root.id, order: rows.length }
      node(0, { key: brandString<TreeKey>(title), title, node: { session, edge }, depth, quick: ['more'], restoreOwner: owner,
        ...options.open === undefined ? {} : { expanded: options.open, aggregate: { ...common(title).aggregate, descendants: 1 } } })
    }
    if (separate) child('列出写入的调用点')
    else {
      child('找会话写入点', { own: branch })
      child('审查员：看 diff', { codex: true, open: branch })
      if (branch) child('复查并发锁', { deeper: true, codex: true })
      child('补过期用例')
      child('测试员：跑端到端', branch ? {} : { open: true })
      if (!branch) child('整理失败用例', { deeper: true })
    }
    node(0, { key: brandString<TreeKey>('old'), quick: ['restore', 'more'],
      node: { session: { ...sessions[0]!, archivedAt: Date.now() - 3_600_000 } } })
    if (separate) for (const i of [1, 2]) node(i, { quick: ['restore', 'more'] })
    menu = [
      { type: 'actions', items: [{ action: 'open', disabled: false }] },
      { type: 'actions', items: [{ action: 'copy', disabled: false, items: [{ action: 'copy', field: 'id', disabled: false }] }] },
      { type: 'actions', items: [{ action: 'detach', disabled: false }] },
    ]
    if (branch) menus.set(brandString<TreeKey>('找会话写入点'), menu.slice(0, 2))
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
    menu = ['open', 'restore'].map(action => ({ type: 'actions', items: [{ action: action === 'open' ? 'open' : 'restore', disabled: false }] }))
  } else if (page === 'results' || page === 'context' || page === 'noResults') {
    const empty = page === 'noResults'
    const deep = page === 'results'
    snapshot = { ...snapshot, search: { query: empty ? 'zzz' : '会话' }, matches: empty ? 0 : sessions.length }
    if (!empty) {
      header('projects', 1)
      rows.push({ ...common('acme'), type: 'project', project: acme, expanded: true, unread: 0, archived: 0, archivable: 0 })
      node(0, { priority: 'running', hits: [[1, 3]], time: sessions[0]!.lastPromptAt! })
      node(1, { priority: 'attention', hits: [[2, 4]], time: sessions[1]!.lastPromptAt!, quick: ['archive', 'more'] })
      if (deep) node(4, { path: ['查限流顺序', '调研员：读旧实现'], hits: [[2, 4]], time: sessions[4]!.lastPromptAt!, quick: ['archive', 'more'] })
      snapshot = { ...snapshot, focus: deep ? rows[2]!.key : null, matches: deep ? 3 : 2 }
    }
    menu = [
      { type: 'actions', items: [{ action: 'open', disabled: false }, { action: 'openNew', disabled: false }] },
      { type: 'actions', items: [{ action: 'pin', disabled: false }, { action: 'unread', disabled: false }] },
      { type: 'actions', items: [{ action: 'copy', disabled: false }, { action: 'reveal', disabled: false }] },
      { type: 'actions', items: [{ action: 'rename', disabled: false }, { action: 'archive', disabled: false }] },
    ]
  } else {
    const manual = page === 'manual'
    menu = [{ type: 'actions', items: [
      option('group', undefined, [option('location', true), option('status', false)]),
      option('sort', undefined, [option('prompt', !manual), option('created', false), option('manual', manual)]),
      option('show', undefined, [option('showTime', true), option('showProject', false)]),
      option('filter', undefined, [option('project', true)]),
    ] }]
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
    menu: key => menus.get(key) ?? menu,
    watchMenu: (key, listener) => {
      listener(menus.get(key) ?? menu)
      return () => {}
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

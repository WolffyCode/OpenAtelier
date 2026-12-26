/**
 * The gallery's scenes: the draft's sample tree (对话树目录.html common.js TREE_S — acme-api and web-app, the names are
 * examples), placed where the draft's 1440 × 900 page puts its card, so a shot lays over the draft's at the same scale.
 * Times count back from the page's clock, which tree-gallery.e2e.ts fixes before the page loads.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Catalog, Id, TreeProject, ProjectId, TreeSession, Status, TreeState } from '@openatelier/chat-tree-model'
import { initialTreeState } from '@openatelier/chat-tree-model'

/** The page's fixed clock, read once as the scenes are made. */
const NOW = Date.now()

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export interface GalleryScene {
  readonly page?: 'archive' | 'projectArchive' | 'emptyArchive' | 'family' | 'ownArchive' | 'branchArchive' | 'results' | 'noResults' | 'context' | 'display' | 'status' | 'manual'
  readonly name: string
  /** The card's place and size on the draft's page (01 measures x 60, y 60, 380 × 780). */
  readonly at: { readonly x: number; readonly y: number }
  readonly size: { readonly w: number; readonly h: number }
  readonly catalog: Catalog
  /** What the catalog turns into once the list is drawn, for a scene that starts from a read list. */
  readonly then?: Catalog
  readonly state: TreeState
}

const IDLE: Status = { failed: false, running: false, unread: false }
const STATUS = {
  idle: IDLE,
  running: { ...IDLE, running: true },
  attention: { ...IDLE, pending: 'approval' },
  failed: { ...IDLE, failed: true },
  unread: { ...IDLE, unread: true },
} as const satisfies Record<string, Status>

const CLI = {
  claude: { id: 'claude', name: 'Claude Code' },
  codex: { id: 'codex', name: 'Codex' },
  deepseek: { id: 'deepseek', name: 'DeepSeek' },
} as const

const ALL_ACTIONS = ['open', 'new', 'pin', 'unpin', 'rename', 'read', 'unread', 'fork', 'stop', 'archive', 'restore', 'reveal'] as const

// Test data names its own ids; the model's brands are only for ids it gives out.
const projectId = (name: string) => brandString<ProjectId>(`project:${name}`)
const ids = new Map<string, Id>([['search-0', brandString<Id>('session-c9e421fa-61d8-4781-9a57-8afb02731d54')]])

/** Stable fixture IDs keep project lists, pins and edges pointing to the same UUID. */
export function sessionId(name: string): Id {
  const known = ids.get(name)
  if (known) return known
  const prefix = (0xa000 + ids.size).toString(16)
  const id = brandString<Id>(`session-${prefix}5e73-7ae8-4dc4-a4cd-b2e6768353a1`)
  ids.set(name, id)
  return id
}

function project(name: string, path: string, createdAt = NOW - 30 * DAY_MS): TreeProject {
  return { id: projectId(name), path, title: name, createdAt, availability: 'ok', can: ALL_ACTIONS }
}

function session(name: string, fields: {
  readonly title: string | null
  readonly project: ProjectId | null
  readonly cli: keyof typeof CLI
  readonly ago: number
  readonly status?: Status
}): TreeSession {
  const lastPromptAt = NOW - fields.ago
  return {
    id: sessionId(name), kind: 'ordinary', project: fields.project, title: fields.title, status: fields.status ?? IDLE,
    can: ALL_ACTIONS, cli: CLI[fields.cli], model: 'Opus 5.5 · Medium', ...fields.project === null ? {} : { cwd: '~/code' },
    createdAt: lastPromptAt - HOUR_MS, lastPromptAt, lastActiveAt: lastPromptAt, archived: false,
  }
}

/** acme-api was made on 12-03 at 14:20, the time 图 09's tip shows. */
const ACME = project('acme-api', '~/code/acme-api', new Date(2026, 11, 3, 14, 20).getTime())
const WEB = project('web-app', '~/code/web-app')

/** The draft's main list (图 01): one pinned, acme-api open with nine (five shown), web-app folded, two loose. */
const MAIN_SESSIONS: readonly TreeSession[] = [
  session('fix', { title: '修登录被踢出', project: ACME.id, cli: 'claude', ago: 2 * MINUTE_MS, status: STATUS.unread }),
  session('expiry', { title: '补会话过期的测试', project: ACME.id, cli: 'claude', ago: 2 * MINUTE_MS, status: STATUS.running }),
  session('migrate', { title: '迁移会话表', project: ACME.id, cli: 'claude', ago: 7 * MINUTE_MS, status: STATUS.attention }),
  session('redis', { title: '把 Redis 客户端换成连接池', project: ACME.id, cli: 'codex', ago: 39 * MINUTE_MS, status: STATUS.failed }),
  session('notes', { title: '整理发版说明', project: ACME.id, cli: 'deepseek', ago: HOUR_MS, status: STATUS.unread }),
  session('rate', { title: '查限流顺序', project: ACME.id, cli: 'claude', ago: 4 * HOUR_MS }),
  session('bench', { title: '压测脚本', project: ACME.id, cli: 'deepseek', ago: DAY_MS + HOUR_MS }),
  session('login', { title: '登录页改版', project: ACME.id, cli: 'claude', ago: 3 * DAY_MS }),
  session('cache', { title: '缓存失效排查', project: ACME.id, cli: 'claude', ago: 4 * DAY_MS }),
  session('docs', { title: '补接口文档', project: ACME.id, cli: 'codex', ago: 5 * DAY_MS }),
  session('web', { title: '首页改版', project: WEB.id, cli: 'claude', ago: 3 * HOUR_MS, status: STATUS.unread }),
  session('rust', { title: 'Rust 生命周期怎么理解', project: null, cli: 'deepseek', ago: 0 }),
  session('ask', { title: '随便问问', project: null, cli: 'claude', ago: 2 * HOUR_MS }),
]

/** A new tree (图 02): no project yet; the conversations without one are shared by every tree, one still untitled. */
const NEW_TREE_SESSIONS: readonly TreeSession[] = [
  session('rust', { title: 'Rust 生命周期怎么理解', project: null, cli: 'deepseek', ago: 0 }),
  session('ask', { title: '随便问问', project: null, cli: 'claude', ago: 2 * HOUR_MS }),
  session('untitled', { title: null, project: null, cli: 'claude', ago: 5 * MINUTE_MS }),
]

/**
 * The five states (图 03): acme-api open with one of each, web-app holding one that waits for the user, and one
 * finished unseen without a project, so the two folded headers each show their most pressing state.
 */
const STATE_SESSIONS: readonly TreeSession[] = [
  session('expiry', { title: '补会话过期的测试', project: ACME.id, cli: 'claude', ago: 2 * MINUTE_MS, status: STATUS.running }),
  session('migrate', { title: '迁移会话表', project: ACME.id, cli: 'claude', ago: 7 * MINUTE_MS, status: STATUS.attention }),
  session('redis', { title: '把 Redis 客户端换成连接池', project: ACME.id, cli: 'codex', ago: 39 * MINUTE_MS, status: STATUS.failed }),
  session('notes', { title: '整理发版说明', project: ACME.id, cli: 'deepseek', ago: HOUR_MS, status: STATUS.unread }),
  session('rate', { title: '查限流顺序', project: ACME.id, cli: 'claude', ago: 4 * HOUR_MS }),
  session('web', { title: '首页改版', project: WEB.id, cli: 'claude', ago: 3 * HOUR_MS, status: STATUS.attention }),
  session('rust', { title: 'Rust 生命周期怎么理解', project: null, cli: 'deepseek', ago: 0, status: STATUS.unread }),
]

const UNASSIGNED = MAIN_SESSIONS.filter(each => each.project === null)

/** 图 09: acme-api open with two, web-app folded with one. */
const PROJECT_HOVER_SESSIONS: readonly TreeSession[] = [
  ...UNASSIGNED,
  session('expiry', { title: '补会话过期的测试', project: ACME.id, cli: 'claude', ago: 2 * MINUTE_MS, status: STATUS.running }),
  session('migrate', { title: '迁移会话表', project: ACME.id, cli: 'claude', ago: 7 * MINUTE_MS, status: STATUS.attention }),
  session('web', { title: '首页改版', project: WEB.id, cli: 'claude', ago: 3 * HOUR_MS }),
]

/** 图 24 (the draft's tPinnedAndAcme with two): one pinned, then acme-api with two. */
const PINNED_AND_TWO: readonly TreeSession[] = [
  ...UNASSIGNED,
  session('fix', { title: '修登录被踢出', project: ACME.id, cli: 'claude', ago: 2 * MINUTE_MS, status: STATUS.unread }),
  session('migrate', { title: '迁移会话表', project: ACME.id, cli: 'claude', ago: 7 * MINUTE_MS, status: STATUS.attention }),
  session('rate', { title: '查限流顺序', project: ACME.id, cli: 'claude', ago: 4 * HOUR_MS }),
]

/** 图 20: the same with 补会话过期的测试 running on top. */
const PINNED_AND_ACME: readonly TreeSession[] = [
  ...PINNED_AND_TWO,
  session('expiry', { title: '补会话过期的测试', project: ACME.id, cli: 'claude', ago: 2 * MINUTE_MS, status: STATUS.running }),
]

/** 图 04: one pinned, then acme-api with four; the pointer rests on 查限流顺序. */
const HOVER_SESSIONS: readonly TreeSession[] = [
  ...PINNED_AND_ACME,
  session('notes', { title: '整理发版说明', project: ACME.id, cli: 'deepseek', ago: HOUR_MS, status: STATUS.unread }),
]

const ARCHIVED: readonly TreeSession[] = ['old1', 'old2', 'old3'].map(name => ({
  ...session(name, { title: name, project: ACME.id, cli: 'claude', ago: 10 * DAY_MS }),
  archived: true,
  archivedAt: NOW - 2 * DAY_MS,
}))

function catalogOf(sessions: readonly TreeSession[], fields: Partial<Catalog> = {}): Catalog {
  return {
    sessions, edges: [], projects: [ACME, WEB], open: [], connection: { phase: 'ready' },
    pinnedSessionIds: [], archiveOrder: [], searchLimit: 200, canPick: true, ...fields,
  }
}

const BILLING = project('billing', '~/code/billing')
const TWO_PROJECTS: TreeState = { ...initialTreeState(), projects: [ACME.id, WEB.id] }
const ONLY_ACME: TreeState = { ...initialTreeState(), projects: [ACME.id] }

/** The draft's card on its 1440 × 900 page (图 01). */
const DRAFT_CARD = { at: { x: 60, y: 60 }, size: { w: 380, h: 780 } } as const

export const GALLERY_SCENES: readonly GalleryScene[] = [
  ...childScenes(),
  ...directoryScenes(),
  {
    name: '07-项目', at: { x: 770, y: 60 }, size: { w: 330, h: 400 },
    state: { ...TWO_PROJECTS, projects: [ACME.id, WEB.id, BILLING.id] },
    catalog: catalogOf([...UNASSIGNED.slice(0, 1), ...ARCHIVED], {
      projects: [ACME, WEB, BILLING], archiveOrder: ARCHIVED.map(each => each.id),
    }),
  },
  {
    name: '07-投递', at: { x: 1120, y: 60 }, size: { w: 300, h: 400 },
    state: TWO_PROJECTS,
    catalog: catalogOf([...UNASSIGNED.slice(0, 1), ...ARCHIVED], { archiveOrder: ARCHIVED.map(each => each.id) }),
  },
  {
    name: '11-选择', at: { x: 40, y: 60 }, size: { w: 360, h: 460 }, state: ONLY_ACME,
    catalog: catalogOf([...MAIN_SESSIONS.slice(0, 6).filter(each => each.id !== sessionId('expiry')), ...ARCHIVED], {
      pinnedSessionIds: [sessionId('fix')], archiveOrder: ARCHIVED.map(each => each.id),
    }),
  },
  {
    name: '11-停止', at: { x: 720, y: 60 }, size: { w: 330, h: 380 }, state: ONLY_ACME,
    catalog: catalogOf([...MAIN_SESSIONS.slice(0, 3), ...ARCHIVED], {
      pinnedSessionIds: [sessionId('fix')], archiveOrder: ARCHIVED.map(each => each.id),
    }),
  },
  {
    name: '14-拖动', at: { x: 40, y: 60 }, size: { w: 360, h: 480 }, state: ONLY_ACME,
    catalog: catalogOf([...MAIN_SESSIONS.slice(0, 6), ...ARCHIVED], {
      pinnedSessionIds: [sessionId('fix')], archiveOrder: ARCHIVED.map(each => each.id),
    }),
  },
  {
    name: '06-失效目录', ...DRAFT_CARD, state: ONLY_ACME,
    catalog: catalogOf([], { projects: [{ ...ACME, availability: 'missing' }] }),
  },
  {
    name: '18-宽卡', ...DRAFT_CARD, state: ONLY_ACME,
    catalog: catalogOf(HOVER_SESSIONS, { pinnedSessionIds: [sessionId('fix')] }),
  },
  {
    name: '18-窄卡', at: DRAFT_CARD.at, size: { w: 260, h: 460 }, state: ONLY_ACME,
    catalog: catalogOf(HOVER_SESSIONS, { pinnedSessionIds: [sessionId('fix')] }),
  },
  {
    name: '01-主列表', ...DRAFT_CARD,
    catalog: catalogOf([...MAIN_SESSIONS, ...ARCHIVED], {
      pinnedSessionIds: [sessionId('fix')], archiveOrder: ARCHIVED.map(each => each.id),
    }),
    state: TWO_PROJECTS,
  },
  {
    name: '02-新树', ...DRAFT_CARD,
    catalog: catalogOf(NEW_TREE_SESSIONS),
    state: initialTreeState(),
  },
  {
    name: '03-状态五档', at: DRAFT_CARD.at, size: { w: 380, h: 640 },
    catalog: catalogOf([...STATE_SESSIONS, ...ARCHIVED], { archiveOrder: ARCHIVED.map(each => each.id) }),
    state: TWO_PROJECTS,
  },
  {
    name: '19-启动中', ...DRAFT_CARD,
    catalog: catalogOf([], { connection: { phase: 'loading' } }),
    state: TWO_PROJECTS,
  },
  {
    name: '19-连不上', ...DRAFT_CARD,
    catalog: catalogOf(MAIN_SESSIONS, { pinnedSessionIds: [sessionId('fix')] }),
    then: catalogOf(MAIN_SESSIONS, { pinnedSessionIds: [sessionId('fix')], connection: { phase: 'offline', retryAt: NOW + 8000 } }),
    state: TWO_PROJECTS,
  },
  {
    name: '04-悬停', at: { x: 40, y: 60 }, size: { w: 360, h: 520 },
    catalog: catalogOf([...HOVER_SESSIONS, ...ARCHIVED], {
      pinnedSessionIds: [sessionId('fix')], archiveOrder: ARCHIVED.map(each => each.id),
    }),
    state: ONLY_ACME,
  },
  {
    name: '09-悬停项目', at: DRAFT_CARD.at, size: { w: 380, h: 420 },
    catalog: catalogOf([...PROJECT_HOVER_SESSIONS, ...ARCHIVED], { archiveOrder: ARCHIVED.map(each => each.id) }),
    state: TWO_PROJECTS,
  },
  {
    name: '20-窄卡260', at: { x: 40, y: 60 }, size: { w: 260, h: 460 },
    catalog: catalogOf([...PINNED_AND_ACME, ...ARCHIVED], {
      pinnedSessionIds: [sessionId('fix')], archiveOrder: ARCHIVED.map(each => each.id),
    }),
    state: ONLY_ACME,
  },
  {
    name: '20-卡330', at: { x: 330, y: 60 }, size: { w: 330, h: 460 },
    catalog: catalogOf([...PINNED_AND_ACME, ...ARCHIVED], {
      pinnedSessionIds: [sessionId('fix')], archiveOrder: ARCHIVED.map(each => each.id),
    }),
    state: ONLY_ACME,
  },
  {
    name: '24-键盘', at: { x: 40, y: 60 }, size: { w: 360, h: 520 },
    catalog: catalogOf([...PINNED_AND_TWO, ...ARCHIVED], {
      pinnedSessionIds: [sessionId('fix')], archiveOrder: ARCHIVED.map(each => each.id), open: [sessionId('migrate')],
    }),
    state: ONLY_ACME,
  },
]

function childScenes(): GalleryScene[] {
  const parent = MAIN_SESSIONS[1]!
  const review = sessionId('review')
  const root = parent
  const child = (name: string, title: string, cli: keyof typeof CLI, minutes: number, status = IDLE): TreeSession => ({
    ...session(name, { title, cli, project: ACME.id, ago: minutes * MINUTE_MS, status }),
    model: cli === 'codex' ? 'gpt-6.3' : 'Sonnet 5.5',
    can: [...ALL_ACTIONS, 'detach'],
  })
  const writer = child('writer', '找会话写入点', 'claude', 9)
  const reviewer = child('review', '审查员：看 diff', 'codex', 3)
  const runner = child('run', '补过期用例', 'claude', 1, STATUS.running)
  const helper = child('helper', '测试员：跑端到端', 'claude', 0, STATUS.running)
  const grand = child('grand', '复查并发锁', 'codex', 3)
  const dsParent = child('ds-parent', '整理发版说明', 'deepseek', 60, STATUS.unread)
  const ds = child('ds', '汇总这周的提交', 'deepseek', 60)
  const earlier = child('earlier', '读旧实现', 'claude', 12)
  const archiveExamples = ['旧版限流方案', '试 Redis 集群', '接口超时统一'].map((title, index) => ({
    ...ARCHIVED[index]!, title, archivedAt: NOW - HOUR_MS - index * DAY_MS,
  }))
  const basic = [writer, reviewer, runner, helper]
  const make = (name: string, x: number, w: number, h: number, kids = basic, y = 60): GalleryScene => {
    const archive = name.startsWith('30e')
    const expanded = name === '28-展开'
    const rows = kids.map((kid) => {
      if (!archive) return kid
      return { ...kid, status: IDLE, archived: kid.id === writer.id }
    })
    const closed = name === '28-折叠'
    const enabled = name !== '28-无脱离'
    const withGrand = kids.includes(reviewer)
    const sessions = [
      { ...root, status: archive ? IDLE : root.status, archived: archive, archivedAt: NOW },
      ...rows.map(kid => enabled ? kid : { ...kid, can: ALL_ACTIONS }),
      ...withGrand ? [grand] : [], ...archiveExamples,
      ...expanded ? [dsParent, ds, MAIN_SESSIONS[5]!] : [],
      ...closed || name === '30c-成功' ? [MAIN_SESSIONS[2]!, MAIN_SESSIONS[5]!] : [],
      ...name === '29-打开' ? [MAIN_SESSIONS[2]!] : [],
    ]
    const edges: Catalog['edges'][number][] = rows.map((item, order) => ({
      role: item.id === review || item.id === helper.id ? 'logical' : 'agent',
      parent: root.id, child: item.id, order,
    }))
    if (withGrand) edges.push({ role: 'agent', parent: review, child: grand.id, order: 0 })
    if (expanded) edges.push({ role: 'agent', parent: dsParent.id, child: ds.id, order: 0 })
    const expandedNodes = closed ? [] : [root.id]
    if (expanded) expandedNodes.push(dsParent.id)
    if (archive) expandedNodes.push(review)
    const open = name.startsWith('29-') ? [helper.id] : []
    return { name, at: { x, y }, size: { w, h },
      state: { ...ONLY_ACME, expandedNodes },
      catalog: catalogOf(sessions, { edges, open, archiveOrder: sessions.filter(item => item.archived).map(item => item.id) }),
    }
  }
  return [
    make('28-折叠', 40, 380, 300),
    make('28-展开', 460, 420, 400),
    make('28-更多', 40, 380, 380, [earlier, ...basic, ...['一', '二', '三'].map(n => child('more-' + n, '补充测试' + n, 'codex', 12))], 480),
    make('28-无脱离', 460, 420, 400),
    make('28b-图标', 40, 420, 340),
    make('28b-窄卡', 40, 260, 250, basic, 540),
    make('29-打开', 40, 380, 400),
    make('30-菜单', 40, 400, 300, basic.slice(0, 3)),
    make('30-运行菜单', 760, 380, 300, [writer, runner, helper]),
    make('30b-确认', 40, 420, 380),
    make('30b-在跑', 500, 420, 380),
    make('30b-重试', 960, 440, 380),
    make('30c-成功', 40, 420, 420),
    make('30d-归档', 40, 400, 340),
    make('30e-父已归档菜单', 460, 440, 340),
  ]
}

function directoryScenes(): GalleryScene[] {
  const history = ['旧版限流方案', '试 Redis 集群', '接口超时统一', '随手查个正则', '上次的记录'].map((title, index) => {
    const ago = ([0, 1, 3, 12, 15][index] ?? index) * DAY_MS
    const cli = (['claude', 'codex', 'deepseek'] as const)[index] ?? 'claude'
    return {
      ...session('archived-' + String(index), { title, project: index < 3 ? ACME.id : null, cli, ago }),
      archived: true, archivedAt: NOW - ago,
    }
  })
  const archived = catalogOf(history, { archiveOrder: history.map(item => item.id) })
  const parent = { ...history[0]!, title: '补会话过期的测试' }
  const children = ['找会话写入点', '审查员：看 diff', '复查并发锁', '补过期用例', '测试员：跑端到端'].map((title, i) => ({
    ...session(title, { title, project: ACME.id, cli: i === 1 || i === 2 ? 'codex' : 'claude', ago: HOUR_MS }),
    archived: i === 0,
  }))
  const family = catalogOf([parent, ...children, ...history.slice(1, 4)], {
    edges: children.map((child, order) => ({
      role: 'agent', parent: order === 2 ? sessionId('审查员：看 diff') : parent.id, child: child.id, order,
    })),
  })
  const orphan = session('orphan', { title: '核对旧日志', project: ACME.id, cli: 'codex', ago: HOUR_MS })
  const archivedOrphan = history[0]!
  const missing = catalogOf([orphan, archivedOrphan], {
    edges: [orphan, archivedOrphan].map((child, order) => ({
      role: 'agent', parent: sessionId('deleted'), child: child.id, order,
    })),
    archiveOrder: [archivedOrphan.id],
  })
  const pages = Array.from({ length: 25 }, (_, i) => ({
    ...session('page-' + String(i), { title: '记录 ' + String(i + 1), project: ACME.id, cli: 'claude', ago: i * DAY_MS }),
    archived: true, archivedAt: NOW - i * DAY_MS,
  }))
  const searchable = ['🚀会话和会话', '再试会话', '对话草案'].map((title, index) =>
    session('search-' + String(index), { title, project: ACME.id, cli: 'codex', ago: index * HOUR_MS }))
  const matches = MAIN_SESSIONS.slice(1, 3)
  const withChild = catalogOf([
    ...matches, session('rate', { title: '查限流顺序', project: ACME.id, cli: 'claude', ago: 4 * HOUR_MS }),
    session('research', { title: '调研员：读旧实现', project: ACME.id, cli: 'codex', ago: 4 * HOUR_MS }),
    session('check', { title: '核对会话限流', project: ACME.id, cli: 'codex', ago: 4 * HOUR_MS }),
  ], { edges: [
    { role: 'agent', parent: sessionId('rate'), child: sessionId('research'), order: 0 },
    { role: 'agent', parent: sessionId('research'), child: sessionId('check'), order: 0 },
  ] })
  const groups = catalogOf([...MAIN_SESSIONS.slice(0, 7), ...ARCHIVED], {
    pinnedSessionIds: [sessionId('fix')], archiveOrder: ARCHIVED.map(item => item.id),
  })
  const at = (x: number, w: number, h: number) => ({ at: { x, y: 60 }, size: { w, h } })
  return [
    { name: '16-上级已不存在', ...at(40, 360, 560), state: ONLY_ACME, catalog: missing },
    { name: '16-分页', ...at(40, 360, 820), state: ONLY_ACME,
      catalog: catalogOf(pages, { archiveOrder: pages.map(item => item.id) }) },
    { name: '17-范围', ...at(40, 360, 420), state: ONLY_ACME,
      catalog: catalogOf([...searchable, ...ARCHIVED], { archiveOrder: ARCHIVED.map(item => item.id), searchLimit: 2 }) },
    { name: '16-归档祖先', page: 'family', at: { x: 440, y: 540 }, size: { w: 440, h: 340 }, catalog: archived, state: ONLY_ACME },
    { name: '30d-单独归档', page: 'ownArchive', ...at(920, 480, 340), catalog: archived, state: ONLY_ACME },
    { name: '30e-父已归档', page: 'branchArchive', ...at(460, 440, 340), catalog: family,
      state: { ...ONLY_ACME, expandedNodes: [parent.id, sessionId('审查员：看 diff')] } },
    { name: '16-已归档', page: 'archive', ...at(40, 360, 560), catalog: archived, state: ONLY_ACME },
    { name: '16-只看项目', page: 'projectArchive', ...at(760, 340, 300), catalog: archived, state: ONLY_ACME },
    { name: '16-空', page: 'emptyArchive', ...at(1120, 300, 300), catalog: catalogOf([]), state: ONLY_ACME },
    { name: '17-搜索', page: 'results', ...at(40, 360, 420), catalog: withChild, state: ONLY_ACME },
    { name: '17-没命中', page: 'noResults', ...at(440, 330, 300), catalog: withChild, state: ONLY_ACME },
    { name: '17-右键', page: 'context', ...at(800, 340, 420), catalog: catalogOf(matches), state: ONLY_ACME },
    { name: '17b-显示', page: 'display', ...at(40, 360, 520), catalog: groups, state: TWO_PROJECTS },
    { name: '17b-状态', page: 'status', ...at(760, 360, 560), catalog: groups,
      state: { ...TWO_PROJECTS, preferences: { ...TWO_PROJECTS.preferences, group: 'status', filter: [ACME.id] } } },
    { name: '14-手动', page: 'manual', ...at(460, 360, 480), catalog: groups,
      state: { ...TWO_PROJECTS, preferences: { ...TWO_PROJECTS.preferences, sort: 'manual' } } },
  ]
}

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
const sessionId = (name: string) => brandString<Id>(`session:${name}`)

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

/** Session and workspace projections consumed by the composer. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { DEFAULT_WORKSPACE_DIRECTORY } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import type { SessionStatsProjection } from '@deepseek-ai/dsh-session-stats/client'
import type { ContextBreakdownProjection, ContextPressureProjection, TokenUsageProjection } from '@deepseek-ai/dsh-token-meter/client'
import type { Computer, ContextUsage, Location, Project, QuickStart } from './types.ts'

/** Suggested editable prompts for a new project chat. */
export const STARTERS: readonly QuickStart[] = [
  { id: 'structure', icon: 'folder', label: '讲讲这个项目的结构', prompt: '看看这个项目的结构，给我讲一遍' },
  { id: 'changes', icon: 'search', label: '最近改了什么', prompt: '最近 7 天改了什么，有没有风险' },
  { id: 'fix', icon: 'zap', label: '找最该先修的问题', prompt: '看一遍这个项目，列出最该先修的三个问题，先别改' },
]

/** Inputs scoped to the Session's host. */
export interface Places {
  hosts: readonly Computer[]
  hostId: string
  sessionId: SessionId
  workspaces: readonly WorkspaceView[]
  /** Directory of a Session no workspace lists, which belongs to the project at that path. */
  directory?: string
  /** Other directories the Session may work in. */
  further?: readonly string[]
}

/**
 * Group sibling directories in workspace order.
 * @param places - current session, available computers and host folders.
 * @param draft - whether the location can still change.
 * @returns display groups and the explicit destination for chats without a project.
 */
export function locationOf(places: Places, draft: boolean) {
  const groups = new Map<string, Project[]>()
  const { hosts, hostId, workspaces, sessionId, directory, further } = places
  const host = hosts.find(item => item.id === hostId) ?? null
  let project: Project | null = null
  let unassigned: WorkspaceView | undefined
  for (const workspace of workspaces) {
    const { path, workspaceId } = workspace
    const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '')
    const split = normalized.lastIndexOf('/')
    const name = normalized.slice(split + 1) || path
    if (name === DEFAULT_WORKSPACE_DIRECTORY && workspace.title === DEFAULT_WORKSPACE_DIRECTORY) {
      unassigned = workspace
      continue
    }
    const parent = path.slice(0, Math.max(1, split))
    const entry = { id: workspaceId, name, path }
    const siblings = groups.get(parent) ?? []
    siblings.push(entry)
    groups.set(parent, siblings)
    if (workspace.sessionIds.includes(sessionId) || path === directory) project = entry
  }
  const location: Location = {
    host, hosts, project, canChange: draft && host?.online === true,
    ...further === undefined ? {} : { directories: further },
    groups: Array.from(groups, ([parent, projects]) => ({ parent, projects })),
  }
  return { location, unassigned }
}

/** Available numbers from the durable metering projections. */
export interface Meter {
  pressure: ContextPressureProjection | undefined
  breakdown: ContextBreakdownProjection | undefined
  stats: SessionStatsProjection | undefined
  usage: TokenUsageProjection | undefined
  /** What an agent says the conversation has cost so far. */
  cost?: ContextUsage['session']['cost']
}

const FILLING = 0.7
const FULL = 0.9

/**
 * Derive occupancy and whole-session metrics without adding missing billing data.
 * @param meter - independently advancing Session projections.
 * @param model - the effective model, never the highlighted one.
 * @returns null when either occupancy input is unknown.
 */
export function contextOf(meter: Meter, model?: string): ContextUsage | null {
  const { pressure, breakdown, stats, usage, cost } = meter
  const used = pressure?.projectedTokens ?? pressure?.pressureTokens
  const max = pressure?.contextWindow
  if (used === undefined || !max || max < 0) return null
  const share = Math.min(1, Math.max(0, used / max))
  let level: ContextUsage['level'] = 'normal'
  if (share >= FULL) level = 'full'
  else if (share >= FILLING) level = 'filling'
  const totals: { tokens?: number; cacheHitPercent?: number } = {}
  if (usage) {
    const input = usage.uncachedInputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
    totals.tokens = input + usage.outputTokens
    if (input > 0) totals.cacheHitPercent = usage.cacheReadTokens / input * 100
  }
  return {
    used, max, percent: Math.round(share * 100), level, turn: breakdown ?? {},
    session: {
      ...totals, ...model ? { model } : {}, ...cost ? { cost } : {},
      ...stats ? { steps: stats.steps, workDurationMs: stats.llmMs + stats.toolMs } : {},
    },
  }
}

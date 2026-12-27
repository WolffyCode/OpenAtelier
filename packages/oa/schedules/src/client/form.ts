/** Schedule form validation and the fields sent by create and edit. */
import type { BackendCalls, ProviderSnapshotEntry } from '@openatelier/backend-contract'
import type { scheduleLocales } from './locales.ts'
import type { Schedule } from './state.ts'

const hourly = '0 * * * *'
const cronBounds = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]] as const

type Existing = Pick<Schedule, 'id' | 'cadence'>
type NewTarget = Extract<Schedule['target'], { type: 'new-agent' }>
type Config = NewTarget['config']
type Invalid = { error: keyof typeof scheduleLocales.en }
type Create = { method: 'create'; args: Parameters<BackendCalls['schedule.create']>[0] }
type Update = { method: 'update'; args: Parameters<BackendCalls['schedule.update']>[0] }

interface ScheduleDraft {
  name: string
  prompt: string
  expression?: string
  maxRuns: string
  expiresAt?: string | null
  config: Pick<Config, 'provider' | 'cwd' | 'model' | 'modeId' | 'thinkingOptionId' | 'archiveOnFinish' | 'isolation'>
}

interface FormContext {
  now: number
  providers: readonly ProviderSnapshotEntry[]
  projectSelected: boolean
}

function cronError(expression: string) {
  if (!expression) return 'schedule.cronRequired'
  const fields = expression.split(/\s+/)
  if (fields.length !== cronBounds.length) return 'schedule.cronFields'
  for (const [index, field] of fields.entries()) {
    const bounds = cronBounds[index]
    if (!bounds) return 'schedule.cronFields'
    for (const part of field.split(',')) {
      const [base, step, extra] = part.split('/')
      if (!base) return 'schedule.cronValue'
      if (step !== undefined) {
        const size = Number(step)
        if (extra !== undefined || !Number.isInteger(size) || size < 1 || String(size) !== step || /^\d+$/.test(base)) {
          return 'schedule.cronStep'
        }
      }
      if (base === '*') continue
      const range = /^(\d+)(?:-(\d+))?$/.exec(base)
      if (!range) return 'schedule.cronValue'
      const start = Number(range[1])
      const end = Number(range[2] ?? range[1])
      if (start < bounds[0] || end > bounds[1] || start > end) return 'schedule.cronValue'
    }
  }
  return null
}

function cadenceFor(expression: string, previous?: Schedule['cadence']) {
  const timezone = previous?.type === 'cron' ? previous.timezone : undefined
  return { type: 'cron' as const, expression, timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone }
}

function selectionError(config: ScheduleDraft['config'], providers: readonly ProviderSnapshotEntry[]) {
  if (!config.provider) return 'schedule.providerRequired'
  const provider = providers.find(entry => entry.provider === config.provider)
  if (!provider) return 'schedule.providerGone'
  if (!provider.models?.length) {
    if (provider.status === 'error' || provider.status === 'unavailable') return 'schedule.providerGone'
    if (provider.status === 'loading' || !provider.models) return 'schedule.modelsLoading'
  }
  const model = config.model?.trim()
  if (model && !provider.models.some(entry => entry.isSelectable !== false && entry.id === model)) return 'schedule.modelGone'
  return null
}

/**
 * @param draft - The visible new-conversation fields. Omitted cadence and expiry mean untouched on edit.
 * @param context - Current time and provider choices for the selected project.
 * @param existing - The original schedule when editing. Heartbeats have a separate, cadence-only form.
 * @returns Create or update arguments, or a message key that blocks submission.
 */
export function prepareSchedule(
  draft: ScheduleDraft, context: FormContext, existing?: Existing & { target: NewTarget },
): Create | Update | Invalid {
  const name = draft.name.trim()
  const prompt = draft.prompt.trim()
  const cwd = draft.config.cwd.trim()
  if (!prompt) return { error: 'schedule.promptRequired' }
  if (!cwd || (!existing && !context.projectSelected)) return { error: 'schedule.projectRequired' }
  const selection = selectionError(draft.config, context.providers)
  if (selection) return { error: selection }

  const initial = existing?.cadence.type === 'cron' ? existing.cadence.expression : hourly
  const expression = draft.expression?.trim() ?? initial
  const error = cronError(expression)
  if (error) return { error }
  let expiresAt = draft.expiresAt
  if (expiresAt != null) {
    const time = Date.parse(expiresAt)
    if (!Number.isFinite(time)) return { error: 'schedule.invalidExpiry' }
    if (time <= context.now) return { error: 'schedule.pastExpiry' }
    expiresAt = new Date(time).toISOString()
  }
  const count = Number.parseInt(draft.maxRuns, 10)
  const maxRuns = Number.isFinite(count) && count > 0 ? count : null
  const { provider, model, modeId, thinkingOptionId, archiveOnFinish, isolation } = draft.config
  const config = {
    provider, cwd,
    ...(archiveOnFinish === undefined ? {} : { archiveOnFinish }),
    ...(isolation === undefined ? {} : { isolation }),
  }
  if (existing) {
    return {
      method: 'update',
      args: {
        id: existing.id, prompt, name: name || null, maxRuns,
        ...(draft.expression === undefined ? {} : { cadence: cadenceFor(expression, existing.cadence) }),
        ...(expiresAt === undefined ? {} : { expiresAt }),
        newAgentConfig: {
          ...config, model: model?.trim() || null, modeId: modeId || null, thinkingOptionId: thinkingOptionId || null,
        },
      },
    }
  }
  return {
    method: 'create',
    args: {
      prompt, cadence: cadenceFor(expression),
      ...(name ? { name } : {}),
      ...(maxRuns ? { maxRuns } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      target: {
        type: 'new-agent',
        config: {
          ...config,
          ...(name ? { title: name } : {}),
          ...(model?.trim() ? { model: model.trim() } : {}),
          ...(modeId ? { modeId } : {}),
          ...(thinkingOptionId ? { thinkingOptionId } : {}),
        },
      },
    },
  }
}

/**
 * @param existing - The selected heartbeat. The target cannot be changed from the form.
 * @param expression - The newly selected cron expression, absent until the user edits it.
 * @returns Only the id and changed cadence, or the reason the edit cannot be saved.
 */
export function prepareHeartbeat(
  existing: Existing & { target: Extract<Schedule['target'], { type: 'agent' }> }, expression?: string,
): Update | Invalid {
  const value = expression?.trim() ?? ''
  const error = cronError(value)
  if (error) return { error }
  return { method: 'update', args: { id: existing.id, cadence: cadenceFor(value, existing.cadence) } }
}

/** Read only explicitly selected native definitions from an administrator-specified file. */
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { sep } from 'node:path'
import { BackendError } from '@openatelier/contracts-backend'
import type { ProviderSelection } from './providers.ts'
import { z } from 'zod'

const nonempty = z.string().refine(value => !!value.trim() && !/\p{Cc}/u.test(value))
const endpoint = nonempty.refine((value) => {
  if (!/^https:\/\/[^/]/iu.test(value) || /[\s?#\\]/u.test(value) || value.split('/')[2]?.includes('@')) return false
  return URL.canParse(value) && new URL(value).protocol === 'https:'
})
const profile = z.object({ id: nonempty, label: nonempty, isDefault: z.boolean().optional() })
const fields = {
  enabled: z.literal(true),
  label: nonempty,
  models: z.array(profile).min(1),
  disallowedTools: z.array(nonempty).optional(),
  additionalModels: z.array(z.never()).length(0).optional(),
  description: z.string().optional(),
  order: z.number().optional(),
  shownModels: z.array(nonempty).optional(),
}
const definition = z.discriminatedUnion('extends', [
  z.strictObject({
    ...fields, extends: z.literal('claude'),
    env: z.strictObject({ ANTHROPIC_AUTH_TOKEN: nonempty, ANTHROPIC_BASE_URL: endpoint }),
  }),
  z.strictObject({
    ...fields, extends: z.literal('codex'),
    env: z.strictObject({ OPENAI_API_KEY: nonempty, OPENAI_BASE_URL: endpoint }),
  }),
])

type Derived = Pick<z.infer<typeof definition>, 'enabled' | 'extends' | 'label' | 'env'> & {
  models: { id: string; label: string; isDefault?: boolean }[]
  disallowedTools?: string[]
}

function requireValid(ok: boolean): asserts ok {
  if (!ok) throw new BackendError('oa:error.invalid')
}

function readSource(path: string, roots: string[]): Record<string, unknown> {
  const canonical = realpathSync(path)
  requireValid(!roots.some(root => canonical.startsWith(root + sep)))
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o022) || stat.nlink !== 1) {
      throw new BackendError('oa:error.forbidden')
    }
    requireValid(stat.size <= 4 * 1024 * 1024)
    const text = readFileSync(fd, 'utf8')
    // JSON.parse silently overwrites duplicate keys, including escaped spellings of an ID.
    let keys = 0
    const data = JSON.parse(text, (_key, value) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) keys += Object.keys(value).length
      return value
    })
    for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/gu)) {
      if (match[1]) keys--
    }
    const providers = data?.agents?.providers
    requireValid(keys === 0 && providers !== null && typeof providers === 'object' && !Array.isArray(providers))
    return providers
  } finally {
    closeSync(fd)
  }
}

/** @param path Trusted local JSON source, required exclusively for derived selections.
 * @param selections Validated public provider choices.
 * @param roots Workspace and data directories that must not contain the source.
 * @returns Native provider overrides for the runtime only. Never serialize or log them.
 */
export function readOverrides(path: string | undefined, selections: ProviderSelection[], roots: string[]):
Record<string, Derived | { enabled: true }> {
  const derived = selections.some(entry => entry.id !== entry.family)
  requireValid(derived === (path !== undefined))
  if (!path) return Object.fromEntries(selections.map(({ id }) => [id, { enabled: true as const }]))
  const source = readSource(path, roots)
  const labels = new Set<string>()
  return Object.fromEntries(selections.map(({ id, family, model }) => {
    requireValid(Object.hasOwn(source, id) && Object.keys(source).filter(key => key.toLowerCase() === id).length === 1)
    const result = definition.safeParse(source[id])
    requireValid(result.success)
    const entry = result.data
    const { label, models, disallowedTools, env } = entry
    const defaults = models.filter(item => item.isDefault)
    requireValid(entry.extends === family && defaults.length === 1 && defaults[0]?.id === model)
    requireValid(new Set(models.map(item => item.id)).size === models.length)
    requireValid(!entry.shownModels?.length || entry.shownModels.includes(defaults[0]!.id))
    const name = label.trim().toLowerCase()
    requireValid(!labels.has(name))
    labels.add(name)
    const approved: Derived = {
      enabled: true, extends: family, label, env,
      models: models.map(({ id, label, isDefault }) => ({
        id, label, ...(isDefault === undefined ? {} : { isDefault }),
      })),
      ...(disallowedTools?.length ? { disallowedTools } : {}),
    }
    return [id, approved]
  }))
}

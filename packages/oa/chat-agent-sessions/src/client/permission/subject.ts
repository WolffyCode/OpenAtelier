/** Approval card content from the original tool details, without parsing the proposed command. */
import type { ApprovalPresentationRequest } from '@deepseek-ai/dsh-client-ui-approval/client'
import type { AgentPermissionRequest } from '@openatelier/backend-contract'
import type { Translate } from '../errors.ts'
import { diffsOf, fileDiffs, type FileChange } from '../transcript/timeline-changes.ts'

const cutShort = /^\.\.\.\[(?:truncated|\d+ more files omitted)\]/mu

/** Preserve ordinary line breaks, tabs and emoji, not invisible command separators or direction overrides. */
function visibleCommand(command: string): string {
  const invisible = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u00a0\u2000-\u200a\u202f\u205f\u2800]/gu
  return command.replace(invisible, (character: string, offset: number) => {
    if (character === '\n' || character === '\t') return character
    if (character === '\r' && command[offset + 1] === '\n') return character
    if (character === '\u200d' && /[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]$/u.test(command.slice(0, offset))
      && /^\p{Extended_Pictographic}/u.test(command.slice(offset + 1))) return character
    if ((character === '\ufe0e' || character === '\ufe0f') && /\p{Extended_Pictographic}$/u.test(command.slice(0, offset))) return character
    if (character === '\ufe0f' && /[0-9#*]/u.test(command[offset - 1] ?? '') && command[offset + 1] === '\u20e3') return character
    const digits = (character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')
    return `⟨U+${digits}⟩`
  })
}

function inputText(input: AgentPermissionRequest['input'], key: string) {
  const value = input?.[key]
  return typeof value === 'string' && value ? value : undefined
}

function outside(path: string, directory: string): boolean {
  if (path.split(/[/\\]/u).includes('..')) return true
  if (!/^(?:[/\\]|[a-z]:[/\\])/iu.test(path)) return false
  const normalize = (value: string) => value.replace(/^\/private(?=\/(?:tmp|var)\/)/u, '').replaceAll('\\', '/').replace(/\/+$/u, '')
  const file = normalize(path)
  const root = normalize(directory)
  return file !== root && !file.startsWith(`${root}/`)
}

/**
 * Describe what the request would do, including the reason and any out-of-project files.
 * @param request - Raw permission request. A question reaching this card is unparseable.
 * @param directory - Conversation's working directory, for the file location note only.
 * @param translate - Text of the approval card.
 * @returns Presentation fields, without any action or side effect.
 */
export function permissionSubject(request: AgentPermissionRequest, directory: string, translate: Translate): ApprovalPresentationRequest {
  const { name, input, detail, metadata, mcp } = request
  const explanation = request.description ? translate('permission.reason', { reason: request.description }) : ''
  const description = (...parts: (string | undefined)[]) => {
    const text = [explanation, ...parts].filter(Boolean).join('\n')
    return text ? { description: text } : {}
  }
  const base = { toolName: name, ...description() }
  const generic = {
    ...base, reason: request.title ?? name,
    command: JSON.stringify(input ?? null, null, 2),
  }
  if (request.kind === 'question') return { ...generic, rejectOnly: true }
  if (request.kind === 'plan') {
    const plan = metadata?.planText
    const text = typeof plan === 'string' && plan ? plan : input?.plan
    return { ...base, reason: translate('permission.plan'), ...(typeof text === 'string' ? { document: text } : {}) }
  }
  // Elicitation inputs describe the form, not tool arguments. The id can be null and the tool unnamed.
  const form = metadata !== undefined && Object.hasOwn(metadata, 'elicitationId')
  if (mcp) {
    return {
      ...base, reason: translate('permission.call'), ...description(`${mcp.server} · ${mcp.tool}`),
      ...(form ? {} : { command: generic.command }),
    }
  }
  if (form) return { ...base, reason: request.title ?? name }
  switch (detail?.type) {
    case 'shell': return {
      ...base, reason: translate('permission.exec'), command: visibleCommand(detail.command),
      ...(detail.cwd ? { location: { label: translate('permission.runsIn'), path: detail.cwd } } : {}),
    }
    case 'read': return { ...base, reason: translate('permission.read'), ...description(detail.filePath) }
    case 'search': {
      const path = inputText(input, 'path')
      const glob = inputText(input, 'glob')
      const type = inputText(input, 'type')
      return {
        ...base, reason: translate('permission.search'), command: detail.query,
        ...(path ? { location: { label: translate('permission.searchIn'), path } } : {}),
        ...description(
          path && outside(path, directory) ? translate('permission.outside') : undefined,
          glob && translate('permission.searchGlob', { glob }), type && translate('permission.searchType', { type }),
        ),
      }
    }
    case 'fetch': return {
      ...base, reason: translate('permission.fetch'),
      ...description(detail.url, detail.prompt ? translate('permission.fetchPrompt', { prompt: detail.prompt }) : undefined),
    }
    case 'sub_agent': return { ...base, reason: translate('permission.task'), ...description(detail.description) }
    case 'edit': case 'write': {
      const path = detail.filePath
      let files: FileChange[] = []
      if (detail.type === 'write') {
        if (detail.content !== undefined) files = [{ path, before: null, after: detail.content }]
      } else if (detail.unifiedDiff !== undefined) {
        files = fileDiffs(path, detail.unifiedDiff)
      } else if (detail.oldString !== undefined || detail.newString !== undefined) {
        files = [{ path, before: detail.oldString ?? '', after: detail.newString ?? '' }]
      }
      const extra: string[] = []
      let external = outside(path, directory)
      const changes = files.flatMap((file) => {
        const hunks = diffsOf(file)
        const diff = 'diff' in file ? file.diff : ''
        const header = /^diff --git a\/(.+) b\/(.+)$/mu.exec(diff)
        const source = /^rename from (.+)$/mu.exec(diff)?.[1] ?? header?.[1] ?? file.path
        const destination = /^rename to (.+)$/mu.exec(diff)?.[1] ?? header?.[2] ?? file.path
        external ||= outside(source, directory) || outside(destination, directory)
        if (source !== destination) extra.push(`${source} → ${destination}`)
        else if (!hunks.length && file.path !== path) extra.push(file.path)
        return hunks
      })
      if (detail.type === 'edit' && cutShort.test(detail.unifiedDiff ?? '')) extra.push(translate('permission.cutShort'))
      if (input?.replace_all === true) extra.push(translate('permission.replacesAll'))
      const showInput = !changes.length || Array.isArray(input?.edits)
      return {
        ...base, reason: translate('permission.files'), location: { label: translate('permission.file'), path },
        ...description(external ? translate('permission.outside') : undefined, ...extra),
        ...(changes.length ? { changes } : {}),
        ...(showInput && input ? { command: generic.command } : {}),
      }
    }
    case 'unknown': return { ...generic, command: JSON.stringify(detail.input ?? input ?? null, null, 2) }
    default: return generic
  }
}

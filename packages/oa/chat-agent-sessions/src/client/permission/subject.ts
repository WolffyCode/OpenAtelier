/** Approval card content from the original tool details, without parsing the proposed command. */
import type { ApprovalPresentationRequest } from '@deepseek-ai/dsh-client-ui-approval/client'
import type { AgentPermissionRequest } from '@openatelier/backend-contract'
import type { Translate } from '../errors.ts'
import { diffsOf, fileDiffs, type FileChange } from '../transcript/timeline-changes.ts'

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
  if (mcp) return { ...generic, reason: `${mcp.server} · ${mcp.tool}` }
  switch (detail?.type) {
    case 'shell': return {
      ...base, reason: translate('permission.exec'), command: detail.command,
      ...(detail.cwd ? { location: { label: translate('permission.runsIn'), path: detail.cwd } } : {}),
    }
    case 'read': return { ...base, reason: translate('permission.read'), ...description(detail.filePath) }
    case 'search': return { ...base, reason: translate('permission.search'), command: detail.query }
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
      const changes = files.flatMap(diffsOf)
      const external = outside(path, directory) || files.some(file => outside(file.path, directory))
      return {
        ...base, reason: translate('permission.files'), location: { label: translate('permission.file'), path },
        ...description(external ? translate('permission.outside') : undefined),
        ...(changes.length ? { changes } : {}),
      }
    }
    case 'unknown': return { ...generic, command: JSON.stringify(detail.input ?? input ?? null, null, 2) }
    default: return generic
  }
}

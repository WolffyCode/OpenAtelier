/** Text attached for one merge request comment, review or failed check. */
import type { SessionOutboundMessage } from '@openatelier/backend-contract'
import { textAttachment } from './input.ts'

type CheckReply = Extract<SessionOutboundMessage, { type: 'checkout.forge.get_check_details.response' }>
type CheckDetails = NonNullable<CheckReply['payload']['details']>

interface Request {
  readonly forge: string
  readonly number: number
  readonly title: string
  readonly url: string
}

interface Activity {
  readonly kind: 'comment' | 'review'
  readonly author: string
  readonly url: string
  readonly body: string
  readonly reviewState?: 'approved' | 'changes_requested' | 'commented'
  readonly age?: string
  readonly location?: {
    readonly path: string
    readonly startLine?: number
    readonly line?: number
    readonly isResolved?: boolean
    readonly isOutdated?: boolean
    readonly threadId?: string
  }
}

interface Check {
  readonly kind: 'check'
  readonly name: string
  readonly status: string
  readonly url: string
  readonly providerLabel: string
  readonly details?: CheckDetails | null
}

const brands = new Map([
  ['github', 'GitHub'], ['gitlab', 'GitLab'], ['gitea', 'Gitea'], ['codeberg', 'Codeberg'], ['forgejo', 'Forgejo'],
])

function locationLabel(location: NonNullable<Activity['location']>) {
  const { path, startLine, line, isResolved, isOutdated, threadId } = location
  let where = path
  if (line !== undefined) {
    where += startLine === undefined ? `:${line}` : `:${startLine}-${line}`
  }
  const parts = [where]
  if (isResolved !== undefined) parts.push(isResolved ? 'resolved' : 'unresolved')
  if (isOutdated !== undefined) parts.push(isOutdated ? 'outdated' : 'current')
  if (threadId && threadId.length <= 24) parts.push('thread ' + threadId)
  return parts.join(' · ')
}

function checkLines(check: Check): string[] {
  const { details, name, status, url, providerLabel } = check
  const lines = [`Check: ${name}`, `Status: ${status}`]
  if (details?.conclusion) lines.push('Conclusion: ' + details.conclusion)
  lines.push('Check URL: ' + url)
  if (!details) return lines
  const target = details.detailsUrl ?? details.url
  if (target) lines.push('Details URL: ' + target)
  const { output, annotations, failedJobs } = details
  if (output?.title) lines.push('Output title: ' + output.title)
  if (output?.summary) lines.push('Output summary: ' + output.summary)
  if (output?.text) lines.push('Output text:', output.text)
  if (annotations.length) lines.push('', 'Annotations:')
  for (const { path, startLine, endLine, annotationLevel, message } of annotations) {
    let location = path || 'unknown location'
    if (path && startLine !== undefined) {
      location += `:${startLine}`
      if (endLine !== undefined) location += `-${endLine}`
    }
    if (annotationLevel) location += ' ' + annotationLevel
    if (message) location += ': ' + message
    lines.push('- ' + location)
  }
  if (failedJobs.length) lines.push('', 'Failed jobs:')
  for (const job of failedJobs) {
    lines.push(`- ${job.name}: ${job.conclusion ?? job.status ?? 'unknown'}`)
    if (job.url) lines.push('  ' + job.url)
    if (job.logTail) lines.push('  ```', ...job.logTail.split('\n').map(line => '  ' + line), '  ```')
    if (job.logTruncated) lines.push('  Log tail truncated to the latest capped lines.')
  }
  if (details.truncated) lines.push('', `Note: Check details were truncated by ${providerLabel}/API or local caps.`)
  return lines
}

/**
 * @param request - Parent change request including its actual forge id.
 * @param entry - A single selected activity or check. Missing items do not select the entire request.
 * @returns The text attachment or null when this entry has no attachable content.
 */
export function reviewAttachment(request: Request, entry: Activity | Check | null) {
  if (!entry) return null
  const gitlab = request.forge === 'gitlab'
  const noun = gitlab ? 'Merge request' : 'Pull request'
  const prefix = gitlab ? '!' : '#'
  const brand = brands.get(request.forge) ?? request.forge
  const provider = entry.kind === 'check' ? entry.providerLabel : brand
  const lines = [
    `${provider} ${noun.toLowerCase()} ${entry.kind}`,
    `${noun}: ${prefix}${request.number} ${request.title}`,
    `${noun} URL: ${request.url}`,
  ]
  if (entry.kind === 'check') {
    if (entry.status !== 'failure') return null
    lines.push(...checkLines(entry))
    return textAttachment(entry.name, lines.join('\n'))
  }

  const body = entry.body.trim()
  if (!body && !(entry.kind === 'review' && entry.reviewState === 'changes_requested')) return null
  lines.push('URL: ' + entry.url, 'Author: ' + entry.author)
  if (entry.kind === 'review' && entry.reviewState) lines.push('State: ' + entry.reviewState)
  if (entry.age) lines.push('Created: ' + entry.age)
  if (entry.location) lines.push('Location: ' + locationLabel(entry.location))
  if (body) lines.push('', body)
  return textAttachment(entry.author, lines.join('\n'))
}

/** Composer text, file references and commands. */
import type { AgentAttachment } from '@openatelier/backend-contract'

/**
 * @param title - Label displayed on the attachment.
 * @param text - Content kept separate from the typed prompt.
 * @returns A plain text attachment.
 */
export function textAttachment(title: string, text: string): Extract<AgentAttachment, { type: 'text' }> {
  return { type: 'text', mimeType: 'text/plain', title, text }
}

/**
 * @param cwd - Working directory of the conversation or draft.
 * @param path - Absolute path or a workspace-relative suggestion.
 * @param kind - Directories keep their trailing slash.
 * @param selection - Optional line label and original excerpt from the editor.
 * @returns Quoted text at the reference's position in the sentence.
 */
export function writeReference(cwd: string, path: string, kind: 'file' | 'directory', selection?: { lines: string; text: string }): string {
  const prefix = cwd.endsWith('/') ? cwd : cwd + '/'
  let name = cwd && path.startsWith(prefix) ? path.slice(prefix.length) : path
  if (kind === 'directory' && !name.endsWith('/')) name += '/'
  const quoted = '"' + name.replace(/"/gu, '\\"') + '"'
  if (selection) return `${quoted}:${selection.lines}\n${selection.text}`
  return quoted
}

/**
 * @param text - Unmodified composer input.
 * @param hasAttachments - Attachments keep archive and fresh-draft commands from running locally.
 * @param reported - CLI names without slashes, or null while unavailable. Only known gaps allow extra local commands.
 * @returns The local action or the original CLI input.
 */
export function commandAction(text: string, hasAttachments: boolean, reported: ReadonlySet<string> | null) {
  const send = { kind: 'send', text } as const
  const trimmed = text.trim()
  if (!hasAttachments) {
    switch (trimmed) {
      case '/exit':
      case '/quit':
      case '/q':
        return { kind: 'archive-agent' } as const
      case '/clear':
      case '/new':
        return { kind: 'replace-agent-with-draft' } as const
    }
  }
  if (!reported) return send
  const command = /^\/(plan|fork|branch)(?:\s+([\s\S]*))?$/u.exec(trimmed)
  const name = command?.[1]
  if (!name || reported.has(name)) return send
  if (name === 'plan') return { kind: 'plan', text: command[2] ?? '' } as const
  if (hasAttachments || command[2]) return send
  return { kind: 'fork' } as const
}

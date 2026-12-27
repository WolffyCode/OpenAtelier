/** Composer text, file references and commands. */
import type { AgentAttachment } from '@openatelier/backend-contract'

type Lines = { startLine: number; endLine: number }

/**
 * @param title - Label displayed on the attachment.
 * @param text - Content kept separate from the typed prompt.
 * @returns A plain text attachment.
 */
export function textAttachment(title: string, text: string): Extract<AgentAttachment, { type: 'text' }> {
  return { type: 'text', mimeType: 'text/plain', title, text }
}

/**
 * @param path - Workspace-relative file path.
 * @param lines - Inclusive one-based selection, omitted for a whole file.
 * @returns The workspace reference sent to the agent.
 */
export function workspaceFile(path: string, lines?: Lines) {
  const relative = path.trim().replace(/^\.\//u, '')
  const name = relative.slice(relative.lastIndexOf('/') + 1)
  const text = `Workspace file: ${relative}`
  if (!lines) return textAttachment(name, text)
  return textAttachment(name, `${text}\nLines: ${lines.startLine}-${lines.endLine}`)
}

/**
 * @param text - The current draft.
 * @param cursor - Position at the end of the active query.
 * @param cwd - Workspace used for directory suggestions.
 * @returns The replacement range and suggestion request, or null outside a mention.
 */
export function fileMention(text: string, cursor: number, cwd: string) {
  const end = Math.min(text.length, Math.max(0, cursor))
  const before = text.slice(0, end)
  for (let start = before.lastIndexOf('@'); start >= 0; start = before.lastIndexOf('@', start - 1)) {
    if (start > 0 && /[\w+]/u.test(before.charAt(start - 1))) continue
    const query = before.slice(start + 1)
    if (/[\s"'<>]/u.test(query)) return null
    return { start, end, request: { cwd, query, limit: 50, includeFiles: true, includeDirectories: true } }
  }
  return null
}

/**
 * @param text - Draft used for the lookup.
 * @param range - Active mention including the at sign.
 * @param path - Selected relative path, or null if the user left the query as typed.
 * @returns The draft with only the chosen mention replaced.
 */
export function insertFileMention(text: string, range: { start: number; end: number }, path: string | null): string {
  if (path === null) return text
  return text.slice(0, range.start) + '"' + path.replace(/"/gu, '\\"') + '"' + text.slice(range.end)
}

/**
 * @param text - Unmodified composer input.
 * @param hasAttachments - A command with attachments always goes to the agent.
 * @returns The local action, or the original CLI input independent of command discovery.
 */
export function commandAction(text: string, hasAttachments: boolean) {
  if (!hasAttachments) {
    switch (text.trim()) {
      case '/exit':
      case '/quit':
      case '/q':
        return { kind: 'archive-agent' } as const
      case '/clear':
      case '/new':
        return { kind: 'replace-agent-with-draft' } as const
    }
  }
  return { kind: 'send', text } as const
}

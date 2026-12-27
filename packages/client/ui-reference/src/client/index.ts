/**
 * The Web `@` reference source: files and folders, found through the cancellable generated Remote namespace.
 * Candidate requests retain an existing Client Session through completion
 * and wait for its initial history open to succeed before contacting the Host.
 *
 * Rows carry only what distinguishes them: a file names its parent directory
 * (nothing at the workspace root), and a directory listing names none because
 * its breadcrumb already does.
 *
 * A file or folder mention in sent text renders as a chip only after the
 * Session's filesystem confirms the path exists; picking a listed candidate
 * confirms it, and any other mention stays original text until a Host stat
 * answers.
 *
 * @module @deepseek-ai/dsh-client-ui-reference/client
 */
// Type-only: pulls the generated Remote API and ctx.remote merge through the Client assembly boundary.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { UserTextNodeProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  FileReference, FolderReference, type FileReferenceInjected, type PathPresenceInjected,
} from './FileReference.tsx'
import { createPathPresence, type MentionSessionId } from './path-presence.ts'
import { fileReferenceRule, folderReferenceRule, mentionPath } from './user-text-rules.ts'
export type {} from './user-text-rules.ts'
import type {
  ClientSessionContext, InputTriggerCrumb, InputTriggerServiceContract, InputTriggerSource,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import type { FileReferenceCandidate } from '@deepseek-ai/dsh-file-reference/types'
import { fileAddressFor, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { en, ja, es, fr, de, ru, pt, NS, zh, type ReferenceKey } from './locales.ts'
import { ReferenceChatTargets } from './chat-targets.ts'
import { registerReferenceMenu } from './context-menu.ts'
import { registerSessionDrop } from './session-drop.ts'

export { ReferenceChatTargets } from './chat-targets.ts'
export type { ReferenceChatChoice, ReferenceChatChooser, ReferenceChatFile } from './chat-targets.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Where file references go when a surface showing several conversations decides it. */
    referenceChatTargets: ReferenceChatTargets
  }
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** File candidates waiting for initial history and their RPC result. */
    referenceCandidates: unknown
  }
}

/** Required services: the trigger registry, the Remote namespaces, and the copy. */
export const inject = [
  'inputTriggers', 'locale', 'sessions', 'remote', 'remote.fileReferences',
  'remote.workspaceFiles', 'sidebarRight', 'slots', 'uiConversation',
]

/**
 * Register the `@file` source and independent file/folder text providers.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-reference: dictionaries')
  const t = ctx.locale.bind(NS)
  const chatTargets = new ReferenceChatTargets()
  const withdrawChatTargets = ctx.reflect.provide('referenceChatTargets', chatTargets)
  ctx.effect(() => () => { void withdrawChatTargets() }, 'ui-reference: chat targets')
  ctx.inject(['contextMenus', 'conversation'], (menuCtx) => { registerReferenceMenu(menuCtx, t, chatTargets) })
  ctx.inject(['conversation'], (dropCtx) => { registerSessionDrop(dropCtx, t) })
  const sessions = ctx.get('sessions') as ISessions
  const presence = createPathPresence((sessionId, path, signal) => ctx.remote.workspaceFiles.stat(sessionId, path, signal))
  ctx.effect(() => () => { presence.dispose() }, 'ui-reference: mention path stats')
  const presenceFor = (sessionId: MentionSessionId): PathPresenceInjected => ({
    keyedHooks: { pathPresence: path => presence.source(sessionId, path) },
  })
  ctx.uiConversation.userText.register(fileReferenceRule)
  ctx.uiConversation.userText.register(folderReferenceRule)
  ctx.slots.inject('conversation.user.text.node', function* () {
    yield ctx.slots.register({
      name: 'conversation.user.text.node', key: 'file', priority: 100, locale: NS,
      inject: (sessionId: UserTextNodeProps<'file'>['sessionId']): FileReferenceInjected => ({
        ...presenceFor(sessionId),
        resolveFilePath: path => resolveWorkspacePath(sessionDirectory(sessions, sessionId), path),
        openFile: (path) => {
          ctx.sidebarRight.openResource(fileAddressFor(sessionId, sessionDirectory(sessions, sessionId), path), { origin: sessionId })
        },
      }),
    }, FileReference)
    yield ctx.slots.register({
      name: 'conversation.user.text.node', key: 'folder', priority: 100, inject: presenceFor,
    }, FolderReference)
  })
  function writeReference(ref: string, session?: ClientSessionContext): string {
    if (!session || !ref.startsWith('@') || /^@\[.*\]\(dsh-session:/u.test(ref)) return ref
    const provider = ctx.get('sessionSources')?.referencesOf(session.sessionId)
    if (!provider) return ref
    const path = mentionPath(ref)
    const directory = path.endsWith('/')
    return provider.write(session.sessionId, directory ? path.slice(0, -1) : path, directory ? 'directory' : 'file')
  }

  const source: InputTriggerSource = {
    trigger: '@',
    name: 'reference',
    showGroupTitle: false,
    async candidates(session: ClientSessionContext, { query, quoted, drilled, signal }) {
      const provider = ctx.get('sessionSources')?.referencesOf(session.sessionId)
      if (!provider && sessions.binding(session.sessionId) === undefined) {
        throw new Error(`reference candidates require a retained session "${session.sessionId}"`)
      }
      let fileItems: readonly FileReferenceCandidate[]
      if (provider) {
        signal.throwIfAborted()
        fileItems = await provider.list(session.sessionId, query, signal)
      } else {
        fileItems = await sessions.using(
          session.sessionId,
          { source: 'referenceCandidates', signal },
          async (reference) => {
            signal.throwIfAborted()
            const state = reference.binding.session.getSnapshot()
            if (state.openState !== 'open') {
              throw state.openError ?? new Error(`session "${session.sessionId}" is not open`)
            }
            const listed = await ctx.remote.fileReferences.list(session.sessionId, query, signal)
            return listed.ok ? listed.value : []
          },
        )
      }
      if (signal.aborted) return []
      // The header already names the directory being listed; rows repeat it only
      // when there is no header to carry it.
      const withLocation = crumbsFor(query, quoted === true, drilled, t) === undefined
      return fileItems.flatMap(candidate => fileCandidate(candidate, quoted === true, withLocation, t, !!provider))
    },
    header(_session: ClientSessionContext, req) {
      return crumbsFor(req.query, req.quoted === true, req.drilled, t)
    },
    onPick({ candidate, session, action }) {
      const value = parseCandidate(candidate.value)
      if (value !== undefined) {
        // A directory row carries two verbs: the settling pick resolves the
        // folder itself as an atomic reference, while the drill action (Tab /
        // row chevron / a header crumb) keeps the literal descent text and
        // the open menu.
        if (value.fileKind === 'directory' && action === 'drill') {
          return { text: value.mention, continue: true }
        }
        const directory = sessionDirectory(sessions, session.sessionId)
        const mention = absoluteMention(value.mention, directory, !!ctx.get('sessionSources')?.referencesOf(session.sessionId))
        // The Host has just listed this path, so its sent echo renders as a chip without a stat.
        presence.confirm(session.sessionId, mentionPath(mention))
        return {
          insert: {
            source: 'reference',
            ref: mention,
            label: value.fileKind === 'directory' ? `${value.label}/` : value.label,
            appearance: value.fileKind === 'directory' ? 'folder' : 'file',
            // A paste into a different project is ordinary text. Only the original chip follows directory changes.
            clipboardText: writeReference(mention, session),
          },
        }
      }
      return undefined
    },
    openReference(session, { ref, appearance }) {
      if (appearance !== 'file') return false
      const path = mentionPath(ref)
      const { sessionId } = session
      ctx.sidebarRight.openResource(fileAddressFor(sessionId, sessionDirectory(sessions, sessionId), path), { origin: sessionId })
      return true
    },
    codec: {
      clipboardText: writeReference,
      serialize: (ref, _signal, session) => Promise.resolve(writeReference(ref, session)),
    },
  }
  const inputTriggers = ctx.get('inputTriggers') as InputTriggerServiceContract
  ctx.effect(() => inputTriggers.registerSource(source), 'ui-reference: @ source')
}

type Translate = (key: ReferenceKey, params?: Record<string, unknown>) => string

/**
 * Spell a listed mention by its absolute path, so the sent text names the same file after the Session's directory moves.
 * @param mention - the listed `@path` spelling, relative to the Session's directory.
 * @param directory - the Session's directory, when known.
 * @param custom - The source can serialize paths containing embedded quotes.
 * @returns the absolute spelling; the listed one when the path is already absolute, no directory is known, or the
 *   absolute path cannot be written as a mention.
 */
function absoluteMention(mention: string, directory: string | undefined, custom: boolean): string {
  const listed = mentionPath(mention)
  const path = resolveWorkspacePath(directory, listed)
  if (path === listed) return mention
  return chipMention({ path, kind: 'file' }, mention.startsWith('@"'), custom) ?? mention
}

interface ReferenceCandidateValue {
  readonly fileKind: FileReferenceCandidate['kind']
  readonly label: string
  readonly mention: string
}

/**
 * The breadcrumb of a drilled directory listing, from the workspace root down
 * to the directory being listed.
 *
 * Only a drill produces one: a path the user typed carries its own context in
 * the draft, while a drill replaced the text they were reading with a deeper
 * one and owes them the way back.
 * @param query - the live query, path text following `@` or `@"`.
 * @param quoted - whether the active token is an open quoted path.
 * @param drilled - whether a drill pick, rather than typing, produced the query.
 * @param t - the reference dictionary.
 * @returns the crumbs, or undefined when this listing needs no header.
 */
function crumbsFor(
  query: string,
  quoted: boolean,
  drilled: boolean,
  t: Translate,
): readonly InputTriggerCrumb[] | undefined {
  if (!drilled) return undefined
  const slash = query.lastIndexOf('/')
  if (slash < 0) return undefined
  const segments = query.slice(0, slash).split('/').filter(segment => segment !== '')
  const crumbs: InputTriggerCrumb[] = [{
    label: t('crumb.root'),
    value: directoryValue(t('crumb.root'), quoted ? '@"' : '@'),
  }]
  for (const [index, segment] of segments.entries()) {
    const path = segments.slice(0, index + 1).join('/')
    const mention = formatFileMention({ path, kind: 'directory' }, quoted)
    // A trail whose steps cannot all be written back as mention text would
    // send the user somewhere they did not click; show no header instead.
    if (mention === undefined) return undefined
    crumbs.push({
      label: segment,
      value: directoryValue(segment, mention),
      ...(index === segments.length - 1 ? { current: true } : {}),
    })
  }
  return crumbs
}

/** Project one directory destination as the drill payload `onPick` already understands. */
function directoryValue(label: string, mention: string): string {
  const value: ReferenceCandidateValue = { fileKind: 'directory', label, mention }
  return JSON.stringify(value)
}

function chipMention(candidate: FileReferenceCandidate, preserveQuote: boolean, custom: boolean): string | undefined {
  const mention = formatFileMention(candidate, preserveQuote)
  if (mention || !custom || !candidate.path.includes('"') || /[\u0000-\u001f\u007f-\u009f]/u.test(candidate.path)) return mention
  // The embedded path is opaque inside a chip. The Session source quotes it for the prompt.
  const path = candidate.kind === 'directory' ? candidate.path + '/' : candidate.path
  return `@"${path}"`
}

function fileCandidate(
  candidate: FileReferenceCandidate,
  preserveQuote: boolean,
  withLocation: boolean,
  t: Translate,
  custom: boolean,
) {
  const mention = chipMention(candidate, preserveQuote, custom)
  if (mention === undefined) return []
  const slash = candidate.path.lastIndexOf('/')
  const name = candidate.path.slice(slash + 1)
  const parent = slash < 0 ? '' : candidate.path.slice(0, slash)
  const directory = candidate.kind === 'directory'
  const value: ReferenceCandidateValue = {
    fileKind: candidate.kind,
    label: name,
    mention,
  }
  return [{
    name: `${name}${directory ? '/' : ''}`,
    // The location is the parent alone: repeating the name the row already
    // shows says nothing, and a workspace-root entry has no parent to name.
    ...(withLocation && parent !== '' ? { description: parent } : {}),
    icon: directory ? 'folder' as const : 'file' as const,
    section: t('section.files'),
    value: JSON.stringify(value),
    ...(directory ? { drill: true } : {}),
  }]
}

function parseCandidate(value: string | undefined): ReferenceCandidateValue | undefined {
  if (value === undefined) return undefined
  return JSON.parse(value) as ReferenceCandidateValue
}

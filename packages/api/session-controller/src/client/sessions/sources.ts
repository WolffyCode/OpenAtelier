/**
 * Sessions kept somewhere other than this Host's Session log. A source supplies their catalog rows and answers the
 * Remote calls the Client object layer makes for them, so one Session implementation serves every conversation.
 *
 * @module @deepseek-ai/dsh-api-session-controller/client/sessions/sources
 */

import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { FileReferenceCandidate } from '@deepseek-ai/dsh-file-reference/types'
import type { CommandDescriptor } from '@deepseek-ai/dsh-commands/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionAddress, SessionSummary } from '../../types.ts'
import type { SessionCallsRemote, SessionCommandsRemote, SessionRemotes } from './remotes.ts'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * A source offers other slash commands for a Session than before. The source that answers for them emits it.
     * @param sessionId - Session whose commands changed.
     * @mode emit
     */
    'session-sources/commands-changed'(sessionId: SessionId): void
  }
}

/** Session calls that address one existing Session; a source answers them for the Sessions it owns. */
export type SessionSourceCalls = Pick<
  SessionCallsRemote,
  'follow' | 'page' | 'prompt' | 'attachment' | 'updateQueue' | 'cancel' | 'rename' | 'projections'
>

/** What a source answers about the slash commands of a Session it owns. */
export interface SessionSourceCommands extends SessionCommandsRemote {
  /**
   * List what the Session offers after `/`. A line naming none of them is sent as a message.
   * @param sessionId - one of the source's Sessions.
   */
  list(sessionId: SessionId): Promise<RemoteResult<readonly CommandDescriptor[]>>
}

/** Owner of Sessions that this Host's Session log does not contain. */
export interface SessionSource {
  /** Catalog rows of every Session the source owns, in its own order. */
  readonly rows: ObservableSnapshot<readonly SessionSummary[]>
  /**
   * Whether the source answers for a Session. A Session just created may be owned before its row arrives.
   * @param sessionId - Session identity from any caller.
   * @returns whether calls for it go to this source instead of the Host's Session log.
   */
  owns(sessionId: SessionId): boolean
  /** The calls for one owned Session, with the Host's request and result types. */
  readonly session: SessionSourceCalls
  /** The slash commands of an owned Session, and of one {@link offersCommands} names. */
  readonly commands: SessionSourceCommands
  /** File candidates and their prompt spelling, including for blank drafts. Both default to the Host's file references. */
  readonly references?: {
    list(id: SessionId, query: string, signal: AbortSignal): Promise<readonly FileReferenceCandidate[]>
    write(id: SessionId, path: string, kind: 'file' | 'directory'): string
  }
  /** Files staged by this source, including for blank drafts. */
  readonly files?: {
    refusalOf(file: Pick<File, 'name' | 'size'>): string | undefined
    upload(id: SessionId, file: File, signal: AbortSignal): Promise<import('@deepseek-ai/dsh-client-file-upload/client').FileUploadValue>
  }
  /**
   * Whether the source answers for the commands of a Session it does not own, such as a blank one it will take over.
   * @param sessionId - Session no source owns.
   */
  offersCommands?(sessionId: SessionId): boolean
  /** Absent for a source whose Sessions cannot be archived. */
  readonly archive?: SessionSourceArchive
}

/** Where a source puts away the Sessions it owns, in place of the Host's archive. */
export interface SessionSourceArchive {
  /**
   * Tell whether archiving would stop work, which the user is asked about first.
   * @param sessionId - owned Session.
   */
  isRunning(sessionId: SessionId): boolean
  /**
   * Archive a Session, whatever it runs, or bring it back.
   * @param sessionId - owned Session.
   * @param archived - whether it is to be put away.
   * @returns once the source has done so; rejects when it could not.
   */
  setArchived(sessionId: SessionId, archived: boolean): Promise<void>
}

/** The service `ctx.sessionSources`, which adds Sessions this Host's Session log does not contain. */
export interface SessionSourceRegistry {
  /**
   * Add a source: its rows join the catalog of `ctx.sessions`, and retaining one opens it through the source.
   * @param source - rows, ownership and the calls answered for them.
   * @returns removal of the source and its rows; an open Session of it stays retained but answers nothing more.
   */
  register(source: SessionSource): () => void
  /**
   * Find who answers about a Session's slash commands.
   * @param sessionId - Session the commands are for.
   * @returns the commands of the source that owns it or offers its own to it, or undefined for a Session of the Host.
   */
  commandsOf(sessionId: SessionId): SessionSourceCommands | undefined
  /** Resolve the source before a draft becomes a Session.
   * @param sessionId Session or blank draft.
   * @returns The source's file handler, if present.
   */
  filesOf(sessionId: SessionId): SessionSource['files']
  /**
   * @param sessionId - Local Session or draft identity.
   * @returns Its optional file reference provider, including before a draft becomes a Session.
   */
  referencesOf(sessionId: SessionId): SessionSource['references']
  /**
   * Execute one slash-command line of a Session, through the source that answers for its commands or the Host.
   * @param call - Session, full command line and attachments.
   * @returns the execution's admission.
   */
  execute(...call: Parameters<SessionSourceCommands['execute']>): ReturnType<SessionSourceCommands['execute']>
  /** The Sessions with a command sent and not answered yet, whoever sent it: it may still change a setting. */
  readonly commandsRunning: ObservableSnapshot<ReadonlySet<SessionId>>
  /**
   * Tell the Sessions of a source from this Host's own, which alone has an Agent that can take uploads for a message.
   * @param sessionId - Session asked about.
   * @returns whether a source keeps it.
   */
  isKeptElsewhere(sessionId: SessionId): boolean
  /**
   * Find where a Session is archived.
   * @param sessionId - Session to put away or bring back.
   * @returns the archive of the source that owns it, or undefined for a Session of the Host.
   */
  archiveOf(sessionId: SessionId): SessionSourceArchive | undefined
}

/** Registered sources and the Remote surface that routes each call to the owner of its Session. */
export class SessionSources {
  private readonly sources = new Set<SessionSource>()
  /** How many commands of a Session are not answered yet; a Session without any has no entry. */
  private readonly unanswered = new Map<SessionId, number>()
  /** The Sessions with a command sent and not answered yet. */
  readonly commandsRunning = createSnapshotStore<ReadonlySet<SessionId>>(new Set())
  /** The Host's Remote surface with Session-addressed calls routed by ownership. */
  readonly remotes: SessionRemotes

  /** @param host - generated Remote namespaces of the connected Host. */
  constructor(private readonly host: SessionRemotes) {
    this.remotes = {
      // The Host surface is a traced service member; reading it per call keeps the caller's connection.
      $stream: options => host.$stream(options),
      subagents: host.subagents,
      commands: { execute: (...call) => this.execute(...call) },
      session: this.routedCalls(),
    }
  }

  /**
   * Add one owner of Sessions.
   * @param source - rows, ownership and calls.
   * @returns removal of exactly this registration.
   */
  add(source: SessionSource): () => void {
    this.sources.add(source)
    return () => { this.sources.delete(source) }
  }

  /**
   * Find who answers about a Session's slash commands.
   * @param sessionId - Session the commands are for.
   * @returns the commands of the source that owns it or offers its own to it, or undefined for a Session of the Host.
   */
  commandsOf(sessionId: SessionId): SessionSourceCommands | undefined {
    return this.sourceFor(sessionId)?.commands
  }

  /** Resolve the source before a draft becomes a Session.
   * @param sessionId Session or blank draft.
   * @returns Its owner or the source that will take over the draft.
   */
  sourceFor(sessionId: SessionId): SessionSource | undefined {
    return this.ownerOf(sessionId) ?? [...this.sources].find(candidate => candidate.offersCommands?.(sessionId) === true)
  }

  /**
   * Execute one slash-command line of a Session.
   * @param call - Session, full command line and attachments.
   * @returns the execution's admission.
   */
  async execute(...call: Parameters<SessionSourceCommands['execute']>): ReturnType<SessionSourceCommands['execute']> {
    const [sessionId] = call
    this.countUnanswered(sessionId, 1)
    try {
      return await (this.commandsOf(sessionId) ?? this.host.commands).execute(...call)
    } finally {
      this.countUnanswered(sessionId, -1)
    }
  }

  private countUnanswered(sessionId: SessionId, change: 1 | -1): void {
    const count = (this.unanswered.get(sessionId) ?? 0) + change
    if (count === 0) this.unanswered.delete(sessionId)
    else this.unanswered.set(sessionId, count)
    this.commandsRunning.set(new Set(this.unanswered.keys()))
  }

  /**
   * Read the Sessions every registered source lists now.
   * @returns their catalog rows.
   */
  rows(): readonly SessionSummary[] {
    return [...this.sources].flatMap(source => source.rows.getSnapshot())
  }

  /**
   * Find the source answering for a Session.
   * @param sessionId - Session identity.
   * @returns the source, or undefined for a Session of this Host's log.
   */
  ownerOf(sessionId: SessionId): SessionSource | undefined {
    for (const source of this.sources) if (source.owns(sessionId)) return source
    return undefined
  }

  private callsFor(sessionId: SessionId): SessionSourceCalls {
    return this.ownerOf(sessionId)?.session ?? this.host.session
  }

  /** A subagent's conversation belongs to its parent's log, which is always the Host's. */
  private callsAt(address: SessionAddress): SessionSourceCalls {
    return address.kind === 'session' ? this.callsFor(address.sessionId) : this.host.session
  }

  /** The generated Remote methods count their arguments, so each call passes on exactly what it was given. */
  private routedCalls(): SessionCallsRemote {
    const { host } = this
    return {
      control: signal => host.session.control(signal),
      create: request => host.session.create(request),
      fork: request => host.session.fork(request),
      search: (...call) => host.session.search(...call),
      list: async (...call) => {
        const result = await host.session.list(...call)
        return result.ok ? { ok: true, value: { items: [...this.rows(), ...result.value.items] } } : result
      },
      follow: (request, ...rest) => this.callsAt(request.address).follow(request, ...rest),
      page: (request, ...rest) => this.callsAt(request.address).page(request, ...rest),
      prompt: (request, ...rest) => this.callsFor(request.sessionId).prompt(request, ...rest),
      attachment: request => this.callsFor(request.sessionId).attachment(request),
      updateQueue: request => this.callsFor(request.sessionId).updateQueue(request),
      cancel: request => this.callsFor(request.sessionId).cancel(request),
      rename: request => this.callsFor(request.sessionId).rename(request),
      projections: (request, ...rest) => this.callsFor(request.sessionId).projections(request, ...rest),
    }
  }
}

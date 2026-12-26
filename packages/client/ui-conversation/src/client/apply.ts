import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
/** Registers the target-neutral Conversation assembly, shell, input, and docks. */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type { Context } from '@deepseek-ai/cordis'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import type { ConversationConfig } from '../types.ts'
import type { ISessions, SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { IconPaperclipOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createSnapshotStore, type BoundActions } from '@deepseek-ai/dsh-client-store'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only service and declaration merges used by this assembly.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ShortcutCommandId, ShortcutFixedCommand } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { FilePickerService } from '@openatelier/file-picker/client/contract'
import { UiConversation } from './conversation/assembly.ts'
import { UserText, PlainUserText, SessionReference } from './user-text/UserText.tsx'
import { sessionReferenceRule } from './user-text/session-reference-rule.ts'
import { collapseWhitespaceRule, trimWhitespaceRule } from './user-text/whitespace-rules.ts'
import type { ConversationFocus, ConversationFocusKind, ViewTab } from './contract/views.ts'
import { inputBarChildren } from './contract/slots.ts'
import type {
  ComposerBarInjected, ConversationInjected, ConversationSessionHeaderInjected, ConversationShellInjected,
  ConversationSessionInjected, DraftFileUploads, UserTextInjected,
} from './contract/slots.ts'
import type { InputNotice } from './contract/input.ts'
import type { ReferenceInsert } from './contract/draft-editor.ts'
import { createConversationStore, readConversationViewPreference } from './stores.ts'
import { formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { ConversationController, IMAGE_EXTENSIONS, UnsupportedImageMediaTypeError, imageMediaTypeOf, isImageMediaType } from './service.ts'
import type { IConversation } from './service.ts'
import { ComposerBlockRegistry } from './input/blocks.ts'
import type { ComposerBlock } from './contract/composer-blocks.ts'
import { InputHub } from './input/hub.ts'
import { createComposerFileIntake } from './input/file-intake.ts'
import { ComposerSubmissionPolicy } from './input/submission-policy.ts'
import { queueDockEntry } from './queue/QueueDock.tsx'
import { EnterBehaviorRow } from './settings/EnterBehaviorRow.tsx'
import type { EnterBehaviorRowInjected } from './settings/EnterBehaviorRow.tsx'
import { ConversationRoot } from './skeleton/ConversationRoot.tsx'
import { ConversationContent } from './skeleton/ConversationContent.tsx'
import { ConversationPanel } from './skeleton/ConversationPanel.tsx'
import { ConversationHeader } from './skeleton/ConversationHeader.tsx'
import { ConversationSession, ConversationSessionHeader } from './skeleton/ConversationSession.tsx'
import { InputBar } from './skeleton/InputBar.tsx'
import { InputBarView } from './skeleton/InputBarView.tsx'
import { installStopShortcut } from './stop-shortcut.ts'
import { TRAJECTORY_VIEW_ID, resolveActiveView } from './view-selection.ts'
import { createViewPins } from './view-pins.ts'
import { en, ja, es, fr, de, ru, pt, NS, zh, type ConversationKey } from './locales.ts'
import { CONVERSATION_SETTINGS_NAMESPACE, type ConversationSettings } from '../submission-settings.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Conversation shell, composer, queue, and dock copy. */
    conversation: ConversationKey
  }
}

/**
 * Services required by the Conversation plugin. `uiSession.sessionStatus` provides the `useSessionStatus` hook the
 * Conversation shell renders with, and `uiResponsive` provides the input bar's `useMobile`, so the plugin unloads and
 * reloads with them.
 */
export const inject = [
  'slots', 'sessions', 'fileUpload', 'uiSession', 'uiSession.sessionStatus', 'uiWorkspace', 'locale', 'configForms',
  'uiResponsive',
]


/** A file or folder of the computer that goes into a draft by its path. */
interface ReferredPath {
  readonly path: string
  /** Shown when the path has no last name of its own. */
  readonly name: string
  readonly isDirectory: boolean
}

/** @returns the draft's reference to a path; undefined when the path has characters a reference cannot carry. */
function referenceTo({ path, name, isDirectory }: ReferredPath): ReferenceInsert | undefined {
  // The path stays absolute, so the sent text names the same file after the Session's directory moves.
  // A completed directory chip needs closed quotes; the directory grammar keeps them open for drill.
  const mention = formatFileMention({ path: isDirectory ? `${path}/` : path, kind: 'file' }, false)
  if (mention === undefined) return undefined
  const label = workspaceTitleOf(path) || name
  return {
    source: 'reference', ref: mention, label: isDirectory ? `${label}/` : label,
    appearance: isDirectory ? 'folder' : 'file', clipboardText: mention,
  }
}

// Stable no-session sources keep the renderer's observable-hook cache and
// hook order unchanged across current-Session transitions.
const ABSENT_NOTICES = {
  getSnapshot: (): InputNotice | null => null,
  subscribe: () => () => {},
}
const ABSENT_BLOCK = {
  getSnapshot: (): ComposerBlock | undefined => undefined,
  subscribe: () => () => {},
}
const EMPTY_LEXICON: ReadonlyMap<'/' | '@', readonly string[]> = new Map()
const ABSENT_LEXICON = {
  getSnapshot: () => EMPTY_LEXICON,
  subscribe: () => () => {},
}
const ABSENT_MENU_LAUNCHER = {
  getSnapshot: (): string | null => null,
  subscribe: () => () => {},
}
const EMPTY_FILE_UPLOADS: DraftFileUploads = {}
const ABSENT_FILE_UPLOADS = {
  getSnapshot: () => EMPTY_FILE_UPLOADS,
  subscribe: () => () => {},
}

/**
 * Browser-shell bridge reporting the harness-host path of a picked file. The
 * Desktop preload exposes it on the application document; a served Web page
 * has none, so every non-image file uploads there.
 */
interface HostPathBridge {
  /** Absolute harness-host path of one picked file, or empty when the shell has none for it. */
  pathFor(file: File): string
}

/** The shell-installed bridge, when this document runs inside the Desktop application. */
function hostPathBridge(): HostPathBridge | undefined {
  return (globalThis as { __DSH_HOST_PATHS__?: HostPathBridge }).__DSH_HOST_PATHS__
}

interface WorkspaceNavigation {
  openSession(sessionId: SessionId): void
  openWorkspace(
    workspaceId: Parameters<ConversationShellInjected['openWorkspace']>[0],
    beforeOpen: (sessionId: SessionId) => void,
  ): Promise<void>
}

/** Action registration used by the composer without importing its command-UI consumer. */
interface FileCommandRegistry {
  register(contribution: {
    name: string
    label(): string
    icon: typeof IconPaperclipOutlineRegular
    available(session: { sessionId: SessionId }): boolean
    ui: { kind: 'action'; run(session: { sessionId: SessionId }): void }
  }): () => void
}

/** Resolve the session-scoped Conversation action face, failing loud. */
function scopedConversation(sessions: ISessions, id: SessionId): IConversation {
  const scoped = sessions.scope(id)
  if (scoped === undefined) throw new Error(`ui-conversation: session "${id}" resolved no scope`)
  const conversation = scoped.get('conversation')
  if (conversation === undefined) {
    throw new Error('ui-conversation: conversation service unavailable through the session scope')
  }
  return conversation
}

/** Resolve package-internal attachment operations from the public service. */
function concreteConversation(ctx: Context): ConversationController {
  const conversation = ctx.get('conversation') as ConversationController | undefined
  if (conversation === undefined) throw new Error('ui-conversation: conversation service unavailable')
  return conversation
}

/**
 * Mount the Conversation core and target-neutral presentation.
 * @param ctx - Client root context.
 * @param config - Host-synced live configuration.
 */
export function apply(ctx: Context, config: SyncedConfig<ConversationConfig>): void {
  const sessions = ctx.sessions
  const slots = ctx.slots
  const fileUploadLimit = config.maxConcurrentFileUploads
  const workspaceNavigation = ctx.get('uiWorkspace') as WorkspaceNavigation
  const uiConversation = new UiConversation(ctx, sessions)
  uiConversation.userText.register(sessionReferenceRule)
  uiConversation.userText.register(collapseWhitespaceRule)
  uiConversation.userText.register(trimWhitespaceRule)
  slots.registerFactory({
    name: 'conversation.user.text',
    scope: 'session',
    inline: true,
    children: {
      'conversation.user.text.node': { kind: 'keyed', scope: 'session', inline: true },
    },
    inject: (): UserTextInjected => ({
      hooks: {
        userTextRevision: {
          getSnapshot: () => uiConversation.userText.getSnapshot(),
          subscribe: listener => uiConversation.userText.subscribe(listener),
        },
      },
      createUserTextEvaluator: () => uiConversation.userText.createEvaluator(),
      reportTransformFailure: (error) => { console.error('[ui-conversation] user-text transformation failed:', error) },
    }),
  }, UserText)
  slots.inject('conversation.user.text.node', function* () {
    yield slots.register({ name: 'conversation.user.text.node', key: 'text', priority: 100 }, PlainUserText)
    yield slots.register({ name: 'conversation.user.text.node', key: 'session', priority: 100 }, SessionReference)
  })

  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-conversation: dictionaries')
  const t = ctx.locale.bind(NS)
  const conversationStore = createConversationStore()
  const submissionPolicy = new ComposerSubmissionPolicy(
    ctx.configForms.get<ConversationSettings>(CONVERSATION_SETTINGS_NAMESPACE),
  )

  ctx.effect(() => () => { submissionPolicy.dispose() })

  ctx.slots.inject('settings.general.group.interaction.item', () => ctx.slots.register({
    name: 'settings.general.group.interaction.item',
    id: 'composer-enter',
    order: 0,
    locale: NS,
    inject: (): EnterBehaviorRowInjected => ({
      hooks: { busyEnter: submissionPolicy.busyEnter },
      setBusyEnter: (behavior) => { submissionPolicy.setBusyEnter(behavior) },
    }),
  }, EnterBehaviorRow))

  const viewTabs = (): ViewTab[] => {
    const tabs: ViewTab[] = []
    for (const entry of slots.entries('conversation.view')) {
      /* v8 ignore next -- list registration validates id at load. */
      if (entry.options.id === undefined) continue
      if (!ctx.configForms.developerTools.enabled.getSnapshot() && entry.options.id === TRAJECTORY_VIEW_ID) continue
      tabs.push({
        id: entry.options.id,
        label: resolveSlotLabel(entry.options.label) ?? entry.options.id,
      })
    }
    return tabs
  }
  const activateView = (sessionId: SessionId, preferred: string | null): void => {
    const active = resolveActiveView(viewTabs(), preferred)
    if (active !== undefined) uiConversation.binding(sessionId).activate(active.id)
  }
  const restoreView = (sessionId: SessionId): void => {
    activateView(sessionId, readConversationViewPreference(sessionId))
  }
  const conversationViews = createSnapshotStore<readonly ViewTab[]>(viewTabs())
  const viewPins = createViewPins()
  const viewActions = {
    getSnapshot: () => slots.entriesOfSlot('conversation.session.header.views.actions').length > 0,
    subscribe: (listener: () => void) => slots.subscribe('conversation.session.header.views.actions', listener),
  }
  const bindings = new Set<SessionBinding>()
  const trackedBindings = new WeakSet<SessionBinding>()
  const trackBinding = (binding: SessionBinding): void => {
    if (trackedBindings.has(binding)) return
    trackedBindings.add(binding)
    bindings.add(binding)
    binding.ctx.effect(() => () => { bindings.delete(binding) }, 'ui-conversation: active Provider binding')
  }
  const refreshViews = (): void => {
    const current = conversationViews.getSnapshot()
    const next = viewTabs()
    const unchanged = current.length === next.length
      && current.every((tab, index) => {
        const candidate = next.at(index)
        return candidate !== undefined && tab.id === candidate.id && tab.label === candidate.label
      })
    if (!unchanged) conversationViews.set(next)
    for (const binding of bindings) restoreView(binding.sessionId)
  }
  ctx.effect(() => {
    const disposeViews = slots.subscribe('conversation.view', refreshViews)
    const disposeLocale = ctx.locale.subscribe(refreshViews)
    const disposeDeveloperTools = ctx.configForms.developerTools.enabled.subscribe(refreshViews)
    return () => {
      disposeDeveloperTools()
      disposeLocale()
      disposeViews()
    }
  }, 'ui-conversation: View selection')

  const stop = (sessionId: SessionId): void => {
    scopedConversation(sessions, sessionId).cancel().catch((_error: unknown) => {
      // Stop failure is published through Session promptError.
    })
  }
  const stopShortcut = createSnapshotStore<readonly string[]>([])
  ctx.inject(['shortcuts'], (scope) => {
    const fixedInputs: readonly ShortcutFixedCommand[] = [
      { id: 'fixed.send' as ShortcutCommandId, label: () => t('input.send'),
        keys: scope.shortcuts.describeBinding({ code: 'Enter', modifiers: [] }).keys,
        bindings: [{ code: 'Enter', modifiers: [] }], group: 'input',
        place: { group: 'chat', order: 50 } },
      { id: 'fixed.newline' as ShortcutCommandId, label: () => t('shortcut.newline'),
        keys: scope.shortcuts.describeBinding({ code: 'Enter', modifiers: ['shift'] }).keys,
        bindings: [{ code: 'Enter', modifiers: ['shift'] }], group: 'input',
        place: { group: 'chat', order: 60 } },
      { id: 'fixed.complementary' as ShortcutCommandId, label: () => t('shortcut.complementary'),
        keys: scope.shortcuts.describeBinding({ code: 'Enter', modifiers: ['primary'] }).keys,
        bindings: [{ code: 'Enter', modifiers: ['control'] }, { code: 'Enter', modifiers: ['meta'] }], group: 'input',
        place: { group: 'chat', order: 70 } },
      { id: 'fixed.slash' as ShortcutCommandId, label: () => t('shortcut.slash'), keys: ['/'],
        bindings: [{ code: 'Slash', modifiers: [] }], group: 'input',
        place: { group: 'chat', order: 90 } },
      { id: 'fixed.mention' as ShortcutCommandId, label: () => t('shortcut.mention'), keys: ['@'],
        bindings: [{ code: 'Digit2', modifiers: ['shift'] }], group: 'input',
        place: { group: 'chat', order: 100 } },
    ]
    for (const command of fixedInputs) {
      scope.effect(() => scope.shortcuts.registerFixed(command), `ui-conversation: ${command.id}`)
    }
    scope.effect(() => installStopShortcut(
      scope.shortcuts, sessions, binding => uiConversation.binding(binding).openTurn, ctx.uiSession, stop,
    ), 'ui-conversation: fixed stop input')
    scope.effect(() => {
      const command: ShortcutFixedCommand = {
        id: 'response.stop' as ShortcutCommandId, label: () => t('input.stop'), keys: ['Esc'], bindings: [{ code: 'Escape', modifiers: [] }], group: 'input',
        place: { group: 'chat', order: 80 },
      }
      const dispose = scope.shortcuts.registerFixed(command)
      stopShortcut.set(command.keys)
      return () => { stopShortcut.set([]); dispose() }
    }, 'ui-conversation: fixed stop reference')
  })

  const inputHub = new InputHub(ctx, t)
  const composerBlocks = new ComposerBlockRegistry((sessionId) => { inputHub.blockChanged(sessionId) })

  ctx.inject(['commandUi'], (scope) => {
    const commands = scope.get('commandUi') as FileCommandRegistry
    scope.effect(() => commands.register({
      name: 'file',
      label: () => t('input.file'),
      icon: IconPaperclipOutlineRegular,
      available: session => inputHub.canPickFiles(session.sessionId),
      ui: { kind: 'action', run: (session) => { inputHub.pickFiles(session.sessionId) } },
    }), 'ui-conversation: File action')
  })

  // Conversation assembly and input share the Session binding lifecycle. The
  // source roster is installed before any consuming Slot entry.
  ctx.uiSession.provide({
    hooks: ['conversation', 'input'],
    props: ['inputActions'],
    resolve: (binding) => {
      trackBinding(binding)
      const shell = inputHub.shellFor(binding)
      const conversation = uiConversation.binding(binding)
      restoreView(binding.sessionId)
      return {
        hooks: {
          conversation: conversation.snapshot,
          input: shell.state,
        },
        props: { inputActions: shell.actions },
      }
    },
  })

  const shellInjected: ConversationShellInjected = {
    openWorkspace: (workspaceId, adopt) => workspaceNavigation.openWorkspace(workspaceId, adopt),
  }

  const registerConversationRoot = () => slots.register({
    name: 'main.conversation',
    children: {
      'conversation.header': { kind: 'single', scope: 'session-maybe' },
    },
  }, ConversationRoot)

  const registerConversationContent = () => slots.registerFactory({
    name: 'conversation.content',
    scope: 'session-maybe',
    locale: NS,
    children: {
      'conversation.session': { kind: 'single', scope: 'session' },
      'conversation.composer': { kind: 'chain', scope: 'session' },
      'conversation.composer.request': { kind: 'chain', scope: 'session' },
      'conversation.composer.bar': { kind: 'single', scope: 'session-maybe' },
      'conversation.input.dock': { kind: 'list', scope: 'session' },
      'conversation.hero.frame': { kind: 'hoc', scope: 'root' },
      'conversation.hero.brand.mark': { kind: 'single', scope: 'root' },
      'conversation.hero.headline': { kind: 'hoc', scope: 'root', inline: true },
      'conversation.hero.workspace': { kind: 'single', scope: 'root' },
      'conversation.hero.agentPreset': { kind: 'single', scope: 'session-maybe' },
      'conversation.hero.options': { kind: 'list', scope: 'session' },
    },
    slots: {
      views: { scope: 'session' },
      widthControls: { scope: 'root' },
    },
    inject: (sessionId: SessionId | undefined): ConversationInjected => ({
      registerSurface: registration => ctx.uiSession.surfaces.register(registration),
      loadsRemoteImages: () => sessionId !== undefined && ctx.get('sessionSources')?.isKeptElsewhere(sessionId) === false,
      hooks: {
        composerBlock: sessionId === undefined ? ABSENT_BLOCK : composerBlocks.storeFor(sessionId),
      },
      moveDraft: (nextId, sourceId = sessionId) => {
        if (sourceId !== undefined && nextId !== sourceId) {
          const from = inputHub.shell(sourceId)
          // A draft with a submission in flight stays with the Session that is admitting it.
          if (from.snapshot.phase !== 'plain' && from.snapshot.phase !== 'claimed') return
          const draft = from.draftSnapshot
          const attachmentIds = from.snapshot.attachmentIds
          const next = inputHub.shell(nextId)
          if (attachmentIds.length === 0 || next.addAttachments(attachmentIds)) {
            const conversation = concreteConversation(ctx)
            conversation.rebindDraftFiles(nextId, attachmentIds, conversation.stagesImages(nextId))
            if (draft.text !== '') {
              const selected = from.caretSpan()
              next.setDraft(draft)
              // A command arrives as its spelling and becomes a chip later, so the offsets of the two drafts differ until then.
              if (draft.command === undefined) next.selectSpan(selected)
              from.setDraft('')
            }
            if (attachmentIds.length > 0) {
              for (const id of attachmentIds) from.removeAttachment(id)
            }
          }
        }
      },
    }),
  }, ConversationContent)

  const registerConversationSession = () => slots.register({
    name: 'conversation.session',
    children: {
      'conversation.view': { kind: 'list', scope: 'session' },
    },
    store: conversationStore,
    inject: (sessionId: SessionId, actions: BoundActions<typeof conversationStore>): ConversationSessionInjected => {
      const openView = (view: string, focus: ConversationFocus): void => {
        if (!viewTabs().some(tab => tab.id === view)) return
        const definition = uiConversation.views.entries().find(entry => entry.target === view)
        if (definition?.accepts?.includes(focus.kind) !== true) return
        activateView(sessionId, view)
        actions.openView(view, focus)
      }
      const inspectionTarget = (kind: ConversationFocusKind) => uiConversation.views.entries().find(definition =>
        definition.accepts?.includes(kind) === true
        && conversationViews.getSnapshot().some(view => view.id === definition.target),
      )
      const inspect = (focus: ConversationFocus): void => {
        const target = inspectionTarget(focus.kind)
        if (target !== undefined) openView(target.target, focus)
      }
      const inspectCall = (callId: string): void => { inspect({ kind: 'tool-call', callId }) }
      const inspectRequest = (turn: number, step: number): void => { inspect({ kind: 'request', turn, step }) }
      const subscribeInspection = (listener: () => void): () => void => {
        const disposeViews = conversationViews.subscribe(listener)
        const disposeDefinitions = uiConversation.views.subscribe(listener)
        return () => { disposeViews(); disposeDefinitions() }
      }
      return {
        hooks: {
          conversationViews,
          inspectCall: {
            getSnapshot: () => inspectionTarget('tool-call') === undefined ? undefined : inspectCall,
            subscribe: subscribeInspection,
          },
          inspectRequest: {
            getSnapshot: () => inspectionTarget('request') === undefined ? undefined : inspectRequest,
            subscribe: subscribeInspection,
          },
        },
        bindDraftPersistence: write => inputHub.shell(sessionId).bindDraftPersistence(write),
        openView,
      }
    },
  }, ConversationSession)

  const registerHeader = () => slots.register({
    name: 'conversation.header',
    children: {
      'conversation.header.leading': { kind: 'single', scope: 'root' },
      'conversation.session.header': { kind: 'single', scope: 'session' },
    },
  }, ConversationHeader)

  const registerSessionHeader = () => slots.register({
    name: 'conversation.session.header',
    locale: NS,
    children: {
      'conversation.session.header.lineage': { kind: 'single', scope: 'session' },
      'conversation.session.header.actions': { kind: 'list', scope: 'session' },
      'conversation.session.header.utilities': { kind: 'list', scope: 'session' },
      'conversation.session.header.corner': { kind: 'single', scope: 'session' },
      'conversation.session.header.views.actions': { kind: 'list', scope: 'root' },
    },
    store: conversationStore,
    inject: (sessionId: SessionId, actions: BoundActions<typeof conversationStore>): ConversationSessionHeaderInjected => ({
      hooks: { conversationViews, entryPins: viewPins.unpinned, entryActions: viewActions },
      setPinned: viewPins.setPinned,
      open: (id) => { workspaceNavigation.openSession(id) },
      selectView: (view) => {
        activateView(sessionId, view)
        actions.setView(view)
      },
    }),
  }, ConversationSessionHeader)

  const fileIntake = createComposerFileIntake()
  // The one dialog for files is another plugin's, so it comes and goes on its own.
  const filePicker = createSnapshotStore<FilePickerService | null>(null)
  const canPickFiles = createSnapshotStore(false)
  ctx.inject(['filePicker'], (scope) => {
    scope.effect(() => {
      filePicker.set(scope.filePicker)
      canPickFiles.set(true)
      return () => {
        filePicker.set(null)
        canPickFiles.set(false)
      }
    }, 'ui-conversation: file picker')
  })
  const registerComposerBar = () => slots.register({
    name: 'conversation.composer.bar',
    locale: NS,
    children: inputBarChildren,
    inject: (sessionId: SessionId | undefined): ComposerBarInjected => {
      if (sessionId === undefined) {
        return {
          registerFileIntake: fileIntake,
          keyboard: undefined,
          addFiles: undefined,
          pickFiles: undefined,
          removeAttachment: undefined,
          resolveDraftAttachments: undefined,
          retryFileUpload: undefined,
          toggleCommandMenu: undefined,
          stop: undefined,
          retry: undefined,
          hooks: {
            stopShortcut,
            busyEnter: submissionPolicy.busyEnter,
            canPickFiles,
            fileUploads: ABSENT_FILE_UPLOADS,
            notices: ABSENT_NOTICES,
            lexicon: ABSENT_LEXICON,
            menuLauncher: ABSENT_MENU_LAUNCHER,
          },
        }
      }
      const conversation = concreteConversation(ctx)
      const shell = inputHub.shell(sessionId)
      const inputTriggers = inputHub.inputTriggers(sessionId)
      const bridge = hostPathBridge()
      const admitted = <T extends Pick<File, 'name' | 'size' | 'type'>>(files: readonly T[]) => {
        const source = ctx.get('sessionSources')?.filesOf(sessionId)
        const errors: string[] = []
        const accepted = files.filter((file) => {
          const error = isImageMediaType(file.type) ? undefined : source?.refusalOf(file)
          if (error !== undefined) errors.push(error)
          return error === undefined
        })
        return { accepted, notice: errors.join('\n') || null }
      }
      /** Add a batch whole: images and files to upload, and references to paths. Returns the rejection copy or null. */
      const addToDraft = (uploads: readonly File[], paths: readonly ReferredPath[]): string | null => {
        if (sessions.binding(sessionId) === undefined) return t('file.sessionUnavailable')
        const { phase } = shell.snapshot
        if (phase === 'adjudicating' || phase === 'submitting' || phase === 'sending') return t('attachment.dropBlocked')
        const references = paths.map(referenceTo)
        if (!references.every(reference => reference !== undefined)) return t('attachment.pathUnsupported')
        try {
          const drafts = conversation.createDrafts(sessionId, uploads, conversation.stagesImages(sessionId))
          if (!shell.addFiles(references, drafts.map(draft => draft.id))) {
            conversation.releaseDraftAttachments(drafts)
            return t('attachment.dropBlocked')
          }
          return null
        } catch (error: unknown) {
          if (error instanceof UnsupportedImageMediaTypeError) return t('image.unsupportedType')
          return error instanceof Error ? error.message : String(error)
        }
      }
      return {
        registerFileIntake: fileIntake,
        keyboard: shell,
        addFiles: (files, directories = new Set()) => {
          const uploads: File[] = []
          const paths: ReferredPath[] = []
          for (const file of files) {
            const directory = directories.has(file)
            if (bridge === undefined && directory) return t('attachment.directoryDesktopOnly')
            const path = bridge?.pathFor(file) ?? ''
            if (directory && path === '') return t('attachment.pathUnavailable')
            if (path === '' || (!directory && (isImageMediaType(file.type) || ctx.get('sessionSources')?.filesOf(sessionId)))) {
              uploads.push(file)
              continue
            }
            paths.push({ path, name: file.name, isDirectory: directory })
          }
          if (uploads.some(file => !isImageMediaType(file.type)) && !conversation.takesFiles(sessionId)) return t('attachment.needsPath')
          const { accepted, notice } = admitted(uploads)
          return addToDraft(accepted, paths) ?? notice
        },
        pickFiles: async (kind, refusalOf) => {
          const picked = await filePicker.getSnapshot()?.pick({
            mode: 'files', title: t(`filePicker.${kind}`), confirmLabel: t('filePicker.confirm'), rememberKey: 'attachment',
            ...(kind === 'images' ? { filters: [{ label: t('filePicker.imageFilter'), extensions: IMAGE_EXTENSIONS }] } : {}),
          })
          if (picked === undefined) return null
          try {
            const facts = await Promise.all(picked.files.map(async file => (
              { file, name: workspaceTitleOf(file.path), type: imageMediaTypeOf(file.path), size: await file.size() }
            )))
            const refusal = refusalOf(facts)
            if (refusal !== null) return refusal
            if (ctx.get('sessionSources')?.filesOf(sessionId)) {
              const { accepted, notice } = admitted(facts)
              const files = await Promise.all(accepted.map(async ({ file, name, type }) => new File([await file.read()], name, { type })))
              return addToDraft(files, []) ?? notice
            }
            const images = facts.filter(({ type }) => isImageMediaType(type))
            const others = facts.filter(({ type }) => !isImageMediaType(type))
            const uploads = await Promise.all(images.map(async ({ file, name, type }) => new File([await file.read()], name, { type })))
            return addToDraft(uploads, others.map(({ file, name }) => ({ path: file.path, name, isDirectory: false })))
          } catch (error: unknown) {
            console.warn('conversation: the picked files could not be read', error)
            return t('file.unreadable')
          }
        },
        removeAttachment: (id) => {
          if (shell.removeAttachment(id)) conversation.releaseDraftAttachment(id)
        },
        resolveDraftAttachments: ids => conversation.resolveDraftAttachments(ids),
        retryFileUpload: (id) => {
          if (sessions.binding(sessionId) !== undefined) conversation.retryFileUpload(sessionId, id)
        },
        toggleCommandMenu: inputTriggers === undefined
          ? undefined
          : (selection) => {
            shell.dismissPopup()
            const snapshot = shell.snapshot
            inputTriggers.toggleSource('command', {
              trigger: '/',
              query: '',
              quoted: false,
              position: snapshot.draft.slice(0, selection.start).trim() === '' ? 'leading' : 'inline',
              span: { ...selection, draftRev: snapshot.draftRev },
            })
          },
        stop: () => { stop(sessionId) },
        retry: (failureSeq) => { inputHub.retry(sessionId, failureSeq) },
        hooks: {
          stopShortcut,
          busyEnter: submissionPolicy.busyEnter,
          canPickFiles,
          fileUploads: conversation.fileUploads,
          notices: shell.notices,
          lexicon: shell.lexicon,
          menuLauncher: inputTriggers?.launcher ?? ABSENT_MENU_LAUNCHER,
        },
      }
    },
  }, InputBar)

  // The Conversation content and its Session body stay available without the full page: embedded hosts render
  // `conversation.content` while no `main` slot is declared. The two child slots are declared by the Factory.
  ctx.effect(() => registerConversationContent(), 'ui-conversation: Conversation content')
  slots.inject('conversation.session', () => registerConversationSession())
  slots.inject('conversation.composer.bar', () => registerComposerBar())
  // The default markup; a view registered at a lower priority number replaces it and keeps the bar's behavior.
  slots.inject('conversation.composer.bar.view', () => slots.register({ name: 'conversation.composer.bar.view' }, InputBarView))
  slots.inject('main', function* () {
    yield slots.register({
      name: 'main',
      key: 'conversation',
      children: { 'main.conversation': { kind: 'single', scope: 'session-maybe', inject: shellInjected } },
    }, ConversationPanel)
    yield registerConversationRoot()
    yield registerHeader()
    yield registerSessionHeader()
  })

  ctx.plugin(ConversationController, {
    input: inputHub,
    blocks: composerBlocks,
    maxConcurrentFileUploads: fileUploadLimit,
  })
  ctx.plugin(queueDockEntry)
}

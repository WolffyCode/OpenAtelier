import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
/**
 * Browser half: the `document.preview` Factory with its renderers, and `text` as a right-Sidebar tab type drawing it.
 *
 * The Factory belongs to a file address, so another package may draw documents
 * on a surface of its own; the `sidebar` setting then leaves the tab types out.
 * The type reaches the Sidebar through its public path only: the definition into
 * `ctx.sidebarRightTabs`, the body into the keyed `sidebar.right.pane.tab`
 * seat, and the chip title into `sidebar.right.pane.tab.title`, both under the
 * definition's `id`. Nothing here reaches into the Sidebar's store, its
 * panes, or its sequence. The file's metadata comes from the standard
 * `useResource`, served by the `file` provider; the content is this type's own
 * business, read through its face. Every import from another
 * client plugin is a type.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type { WorkspaceFileParams } from '@deepseek-ai/dsh-api-workspace-files/client'
export type { SourceExcerpt } from './source/excerpt.ts'
import { SummaryPreview, SummaryTitle } from './SummaryPreview.tsx'
import { SidebarPreview, type SidebarPreviewInjected } from './SidebarPreview.tsx'
import { TextPreview } from './TextPreview.tsx'
import type { TextPreviewInjected } from './TextPreview.tsx'
import { TextTitle } from './TextTitle.tsx'
import { TEXTPREVIEW_ID, textDefinition } from './definition.ts'
import { FILES_PAGE_KIND } from './directory-handoff.ts'
import { textFace, type TextInjected } from './face.ts'
import { createReadPage } from './rpc.ts'
import { createTextStore } from './store.ts'
import { en, ja, es, fr, de, ru, pt, zh } from './locales.ts'
import { DocumentPreviewRegistry } from './document/registry.ts'
import { documentTabInfoFactory } from './document/contract.ts'
import { apply as registerText } from './text/index.ts'
import { apply as registerMarkdown } from './markdown/index.ts'
import { apply as registerHtml } from './html/index.ts'
import { apply as registerImage } from './image/index.ts'
import { apply as registerPdf } from './pdf/index.ts'
import { apply as registerCode } from './code/index.ts'
import { apply as registerSource } from './source/index.ts'
import { apply as registerOffice } from './office/index.ts'
import { apply as registerExcel } from './excel/index.ts'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import type { DocumentPreviewConfig } from '../types.ts'
import { EXCEL_DEFAULTS, OFFICE_DEFAULTS } from '../defaults.ts'

// Values stay package-private unless another package needs them; the plugin
// surface is `apply`, `inject`, and the store factory another registration may
// share, plus the types a consumer of the seat or the store names.
export type { SidebarDocumentPreviewKey } from './locales.ts'
export type { DocumentPreviewInput, SidebarSurroundings, TextPreviewProps } from './TextPreview.tsx'
export type { TextInjected } from './face.ts'
export type { ReadDocumentBytes, DocumentFileBytes, ReadWorkspaceFilePage, SessionFile, WorkspaceFilesReadRemote } from './rpc.ts'
export type { TextPage, TextState, TextStore, TextTabState } from './store.ts'
export type { DocumentContent, DocumentFragmentProps, DocumentPreviewProps, DocumentScrollNavigation, DocumentTextPage } from './document/contract.ts'
export type { DocumentLoadMode, DocumentPreviewDefinition } from './document/registry.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** File-extension renderer registrations, independent from their keyed document bodies. */
    documentPreviews: DocumentPreviewRegistry
  }
}

/** This package's copy namespace. */
const NS = 'sidebarDocumentPreview'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightResourceParamsMap {
    /** File line navigation supported by the text preview. */
    file: WorkspaceFileParams
  }

  interface SidebarRightTabParamsMap {
    /** Transient Markdown supplied when a compaction row is opened. */
    'compaction-summary': { readonly summaryMarkdown: string }
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Text-preview progress, paging, change, control, and failure lines. */
    sidebarDocumentPreview: import('./locales.ts').SidebarDocumentPreviewKey
  }
}

/**
 * Required browser services: the tab registry, the slot registry, copy, and the
 * workspace Remote for bytes and paged text reads.
 */
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'remote', 'remote.workspaceFiles', 'configForms', 'resources', 'fileDrag']

/**
 * Client plugin body: register the preview Factory, its dictionaries and renderers, and the Sidebar's tab types.
 * @param ctx - client root context carrying the registry, slots, copy, and file readers.
 * @param config - Host-synced limits and whether the Sidebar draws documents, read once here; an absent value uses the
 *   schema defaults.
 */
export function apply(ctx: ClientContext, config: SyncedConfig<DocumentPreviewConfig>): void {
  const isInSidebar = config.sidebar.get() ?? true
  const previews = new DocumentPreviewRegistry()
  const disposePreviews = ctx.reflect.provide('documentPreviews', previews)
  ctx.effect(() => disposePreviews)
  if (isInSidebar) ctx.effect(() => ctx.sidebarRightTabs.register(textDefinition()), 'ui-sidebar-documentpreview: text type')
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-sidebar-documentpreview: dictionaries')

  const bindFace = textFace(
    createReadPage(ctx.remote),
    (file, signal) => ctx.remote.workspaceFiles.readBytes(file.sessionId, file.path, {}, signal),
    ctx.resources,
  )
  // The face keeps each tab's reads across unmounts, while a Factory injects at every mount: one face for the one store.
  let face: TextInjected | undefined
  const hooks = { documentPreviews: { getSnapshot: previews.getSnapshot, subscribe: previews.subscribe } }
  ctx.effect(() => ctx.slots.registerFactory({
    name: 'document.preview', scope: 'root', locale: NS, store: createTextStore(),
    children: {
      'sidebar.right.tab.document': { kind: 'keyed', scope: 'root', inject: { hooks: { tabInfo: documentTabInfoFactory } } },
      'sidebar.right.tab.document.actions': { kind: 'list', scope: 'root' },
      'sidebar.right.tab.document.unpreviewable': { kind: 'list', scope: 'root' },
      'sidebar.right.tab.document.action': { kind: 'keyed', scope: 'root', inject: { hooks: { tabInfo: documentTabInfoFactory } } },
    },
    inject: (actions): TextPreviewInjected => {
      face ??= bindFace(actions)
      return { ...face, hooks }
    },
  }, TextPreview), 'ui-sidebar-documentpreview: preview factory')
  registerText(ctx)
  registerMarkdown(ctx)
  registerHtml(ctx)
  registerImage(ctx)
  registerPdf(ctx)
  registerOffice(ctx, config.office.get() ?? OFFICE_DEFAULTS)
  registerExcel(ctx, config.excel.get() ?? EXCEL_DEFAULTS)
  registerCode(ctx)
  registerSource(ctx, config.newFilePreview, isInSidebar)
  if (isInSidebar) registerSidebarTabs(ctx)
}

/** Register the bodies and titles of the Sidebar's file tabs, and the compaction summary's tab type. */
function registerSidebarTabs(ctx: ClientContext): void {
  const directoryPreviews = {
    getSnapshot: () => ctx.sidebarRightTabs.get(FILES_PAGE_KIND) !== undefined,
    subscribe: (listener: () => void) => ctx.sidebarRightTabs.subscribe(listener),
  }
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: TEXTPREVIEW_ID, inject: (): SidebarPreviewInjected => ({ hooks: { directoryPreviews } }) },
    SidebarPreview,
  )), 'ui-sidebar-documentpreview: text body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: TEXTPREVIEW_ID },
    TextTitle,
  )), 'ui-sidebar-documentpreview: text title')
  const summaryId = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/compaction'
  const t = ctx.locale.bind('documentMarkdown')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: summaryId, kind: 'compaction-summary',
    priority: 'builtin', title: () => t('summary.title'),
  }), 'ui-sidebar-documentpreview: compaction summaries')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: summaryId, locale: 'documentMarkdown',
  }, SummaryPreview)), 'ui-sidebar-documentpreview: summary body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: summaryId, locale: 'documentMarkdown',
  }, SummaryTitle)), 'ui-sidebar-documentpreview: summary title')
}

export type { OfficeBodyProps } from './office/OfficeBody.tsx'

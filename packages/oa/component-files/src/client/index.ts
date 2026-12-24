/**
 * Canvas registration of the file tree tab: the kind `openatelier.files`, its body, its menus and `ctx.files`. A file is
 * opened through `ctx.editor`, the file plugin's service, while that plugin is there; the tree does without it otherwise.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import type { MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@openatelier/canvas/client/canvases-contract'
import { CANVAS_TAB_MENU_TARGET, type CanvasComponentType, type CanvasTabMenuItem } from '@openatelier/canvas/client/contract'
import { derived, ValueSource } from '@openatelier/canvas/client/observable'
import { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import type { EditorService } from '@openatelier/component-editor/client/contract'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import type {} from '@openatelier/shell/client/contract'
import type { ReferenceChatTargets } from '@deepseek-ai/dsh-client-ui-reference/client'
import type { TerminalService } from '@openatelier/component-terminal/client/contract'
import type { FilePickerService } from '@openatelier/file-picker/client/contract'
import type { SearchService } from '@openatelier/search/client/contract'
import type { FileIconsService } from '@openatelier/ui-brand/client/file-icons'
import remote from '@openatelier/component-files/remote'
import { namedMenuIcon, type IconName } from '@openatelier/ui-brand/client/icons'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type {} from '@openatelier/component-chat/client/service'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import { isAbsoluteWorkspacePath, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { FILES_IMPLEMENTATION, FILES_KIND, FILES_SERVICE, type FilesKind, type FilesTabState } from '../contract.ts'
import { CardDrops } from './card-drops.ts'
import { chatRow } from './chat.ts'
import { FilesClipboard } from './clipboard.ts'
import { filesCommands } from './commands.ts'
import { Disk, type FileChangesRemote } from './disk.ts'
import { followDrag, TreeDrag } from './dragging.ts'
import { GitStates, type FileFactsRemote } from './git-view.ts'
import { KeptThings, type TreeSettings } from './kept.ts'
import { dictionaries } from './locales.ts'
import { TreeLifetime } from './lifetime.ts'
import { commandRows, emptyMenu, FILES_MENU_ICON, FILES_MENU_TARGET, filesMenu, itemsOf, tabRows } from './menu.ts'
import { OpenWith } from './open-with.ts'
import { createFilesService, stateBeside } from './service.ts'
import { filesStateSchema } from './state.ts'
import { TreeEditing } from './tree-editing.ts'
import { FileTrees, reportFailedOpening } from './trees.ts'
import { FilesSettings } from './view/FilesSettings.tsx'
import { FilesTab, type FilesInjected } from './view/FilesTab.tsx'
import { FilesMenuIcon } from './view/MenuIcon.tsx'

/** The copy namespace of the file tree tab. */
const LOCALE = 'oaFiles'
/** Where the kind sits in a grid: after the conversation tree (1000), before the terminal (1100). */
const GRID_ORDER = 1050
/** The trees' page of the application's settings. */
const SETTINGS_SECTION = 'openatelier.files'
/** After the other rows of a tree's menu. */
const CHAT_ORDER = 20
/** Among the rows of a tab's menu: after the tab's own, before its card's. */
const LOCATE_ORDER = 15
const DEFAULT_SIZE = { w: 320, h: 480 }
const MIN_SIZE = { w: 220, h: 180 }

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    [FILES_KIND]: FilesTabState
  }
}

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/component-files'

/** Services required to show directories and to offer them as `ctx.files`. */
export const inject = ['canvas', 'canvases', 'slots', 'locale', 'contextMenus', 'shortcuts', 'confirm', 'remote', 'remote.desktopFiles']

/** The tree's rows as the canvas takes them for the tab's menu. */
function tabMenuItems(rows: readonly MenuAction[]): readonly CanvasTabMenuItem[] {
  return rows.map(row => ({
    id: row.id,
    label: row.label,
    ...row.icon?.value === undefined ? {} : { icon: row.icon.value as IconName },
    ...row.separatorBefore === true ? { separatorBefore: true } : {},
    ...row.disabled === true ? { enabled: () => row.disabledReason ?? '' } : {},
    ...row.note === undefined ? {} : { note: row.note },
    ...row.checked === undefined ? {} : { checked: row.checked },
    ...row.children === undefined ? {} : { children: tabMenuItems(row.children) },
    run: () => row.run?.(),
  }))
}

/**
 * Mount the Host half on the window's connection.
 * @param ctx - browser plugin scope.
 * @param changes - holds the changes while they are there.
 * @param facts - holds what is told of files while it is there.
 * @returns the release.
 */
function mountHostHalf(
  ctx: Context, changes: ValueSource<FileChangesRemote | undefined>, facts: ValueSource<FileFactsRemote | undefined>,
): () => Promise<void> {
  const mounting = ctx.remote.$mount(remote)
  // Without it the tree still shows files; each change then says that it could not be made.
  mounting.catch((error: unknown) => { console.error('files: the Host half could not be mounted', error) })
  ctx.inject(['remote.fileFacts'], (scope) => {
    scope.effect(() => {
      facts.set(scope.remote.fileFacts)
      return () => { facts.set(undefined) }
    }, 'component-files: file facts')
  })
  ctx.inject(['remote.fileChanges'], (scope) => {
    scope.effect(() => {
      changes.set(scope.remote.fileChanges)
      return () => { changes.set(undefined) }
    }, 'component-files: file changes')
  })
  return async () => {
    const unmount = await mounting.catch(() => undefined)
    await unmount?.()
  }
}

/**
 * Offer file trees to the canvas and to other plugins.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'g-folder', color: 'apricot-light' })
  ctx.effect(() => ctx.locale.register(LOCALE, dictionaries), 'component-files: locale')
  const t = ctx.locale.bind(LOCALE)
  const remoteChanges = new ValueSource<FileChangesRemote | undefined>(undefined)
  const facts = new ValueSource<FileFactsRemote | undefined>(undefined)
  ctx.effect(() => mountHostHalf(ctx, remoteChanges, facts), 'component-files: host half')
  const clipboard = new FilesClipboard()
  const disk = new Disk(() => remoteChanges.getSnapshot())
  const kept = new KeptThings(window)
  ctx.effect(() => () => { kept.dispose() }, 'component-files: kept things')
  const drag = new TreeDrag()
  ctx.effect(() => followDrag(drag), 'component-files: drags out of the window')
  const trees: TabSessions<TreeLifetime> = new TabSessions({
    canvas: ctx.canvas,
    trash: ctx.canvases.trash,
    kind: FILES_KIND,
    create: ({ id }) => new TreeLifetime({
      git: new GitStates(() => facts.getSnapshot()),
      edit: controls => new TreeEditing({
        controls, disk, clipboard, t,
        directory: () => tabs.stateOf(id)?.directory,
        onChanged: (changes) => { kept.follow(changes) },
        openFile: (path) => { tabs.open(id, [path], 'open').catch(reportFailedOpening) },
      }),
    }),
  })
  ctx.effect(() => () => { trees.dispose() }, 'component-files: trees')
  const editor = new ValueSource<EditorService | undefined>(undefined)
  ctx.inject(['editor'], (withEditor) => {
    withEditor.effect(() => {
      editor.set(withEditor.editor)
      return () => { editor.set(undefined) }
    }, 'component-files: file service')
  })
  const terminal = new ValueSource<TerminalService | undefined>(undefined)
  ctx.inject(['terminal'], (withTerminal) => {
    withTerminal.effect(() => {
      terminal.set(withTerminal.terminal)
      return () => { terminal.set(undefined) }
    }, 'component-files: terminals')
  })
  const chats = new ValueSource<ReferenceChatTargets | undefined>(undefined)
  ctx.inject(['referenceChatTargets'], (withChats) => {
    withChats.effect(() => {
      chats.set(withChats.referenceChatTargets)
      return () => { chats.set(undefined) }
    }, 'component-files: conversations')
  })
  const search = new ValueSource<SearchService | undefined>(undefined)
  ctx.inject(['search'], (withSearch) => {
    withSearch.effect(() => {
      search.set(withSearch.search)
      return () => { search.set(undefined) }
    }, 'component-files: search service')
  })
  // It asks this package's Host half, which is mounted here, so neither can wait for the other.
  const filePicker = new ValueSource<FilePickerService | undefined>(undefined)
  ctx.inject(['filePicker'], (withPicker) => {
    withPicker.effect(() => {
      filePicker.set(withPicker.filePicker)
      return () => { filePicker.set(undefined) }
    }, 'component-files: file picker')
  })
  const icons = new ValueSource<FileIconsService | undefined>(undefined)
  ctx.inject(['fileIcons'], (withIcons) => {
    withIcons.effect(() => {
      icons.set(withIcons.fileIcons)
      return () => { icons.set(undefined) }
    }, 'component-files: file icon themes')
  })
  const closing = new AbortController()
  ctx.effect(() => () => { closing.abort() }, 'component-files: file manager calls')
  const programs = new OpenWith({
    applications: path => ctx.remote.desktopFiles.applications({ path }, closing.signal),
    open: async (path, application) => {
      const result = await ctx.remote.desktopFiles.open({ path, application }, closing.signal)
      if (!result.ok) throw result.error
    },
  })
  const settingsPanel = new ValueSource<Context['settingsPanel'] | undefined>(undefined)
  ctx.inject(['settingsPanel'], (withSettings) => {
    withSettings.effect(() => {
      settingsPanel.set(withSettings.settingsPanel)
      return () => { settingsPanel.set(undefined) }
    }, 'component-files: settings panel')
  })
  const tabs: FileTrees = new FileTrees({
    kept,
    openSettings: () => {
      const panel = settingsPanel.getSnapshot()
      return panel === undefined ? undefined : () => { panel.open(SETTINGS_PAGES.files) }
    },
    programs,
    canvas: ctx.canvas,
    trees,
    editor: () => editor.getSnapshot(),
    icons: () => icons.getSnapshot(),
    reveal: async (path) => {
      const result = await ctx.remote.desktopFiles.open({ path, action: 'reveal' }, closing.signal)
      if (!result.ok) throw result.error
    },
    openTerminal: () => {
      const terminals = terminal.getSnapshot()
      if (terminals === undefined) return undefined
      return async (cwd) => {
        const opened = await terminals.open({ cwd })
        if (opened.status === 'rejected') throw /* plain-error: The menu shows its row's own failure text for whatever is thrown. */ new Error(opened.message)
        // The menu gives the keyboard back to the tree; it belongs to what was opened.
        await ctx.canvas.reveal(opened.componentId, { userInitiated: true, focus: true })
      }
    },
    say: (words) => { ctx.contextMenus.notify(words, true) },
    mayOpenMany: (count, anchor) => ctx.confirm.ask({
      title: t('many.title', { count: String(count) }),
      body: t('many.body'),
      confirmLabel: t('many.confirm'),
      danger: false,
      anchor,
      align: 'start',
    }),
  })
  const files = createFilesService(
    ctx.canvas, (directory) => { kept.opened(directory, Date.now()) }, (tabId, path) => { tabs.show(tabId, path, true) },
  )
  ctx.effect(() => ctx.reflect.provide(FILES_SERVICE, files), 'component-files: service')
  ctx.effect(() => ctx.contextMenus.register({
    id: FILES_MENU_TARGET, target: FILES_MENU_TARGET, order: 10,
    resolve: ({ tabId, entries }) => {
      const tree = tabs.menuTree(tabId)
      if (tree !== undefined) return filesMenu(entries, tree, t)
      if (tabs.stateOf(tabId)?.directory !== undefined) return []
      const open = (path: string): void => { void files.setDirectory(tabId, path) }
      return emptyMenu(kept.recent.getSnapshot(), () => { trees.get(tabId)?.chooseFolder?.() }, open, t)
    },
    // The programs for a file may only be known while the menu is open.
    observe: () => [programs.answers],
  }), 'component-files: menus')
  // Apart from the others, which are there at once: who the conversations are may take a moment.
  ctx.effect(() => ctx.contextMenus.register({
    id: 'openatelier.files.chat', target: FILES_MENU_TARGET, order: CHAT_ORDER,
    resolve: ({ entries }, signal) => chatRow(itemsOf(entries), chats.getSnapshot()?.current, t, signal),
  }), 'component-files: add to a conversation')
  // A file's tab says where the file is: its own plugin knows nothing of trees.
  ctx.effect(() => ctx.contextMenus.register({
    id: 'openatelier.files.locate', target: CANVAS_TAB_MENU_TARGET, order: LOCATE_ORDER,
    resolve: ({ tabId }) => {
      const path = editor.getSnapshot()?.getSnapshot(tabId)?.path
      if (path === undefined) return []
      return [{
        id: 'files-locate', label: t('menu.locate'), icon: namedMenuIcon('general/locate'), separatorBefore: true, failureLabel: t('menu.locateFailed'),
        run: async () => {
          const shown = await files.locate({ path, from: tabId })
          if (shown.status === 'rejected') throw /* plain-error: The menu shows its row's own failure text for whatever is thrown. */ new Error(shown.reason)
        },
      }]
    },
  }), 'component-files: where a file is')
  ctx.effect(() => ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
    name: 'contextMenu.icon', key: FILES_MENU_ICON,
  }, FilesMenuIcon)), 'component-files: menu icons')
  const commands = filesCommands({
    t,
    rows: () => {
      const tabId = ctx.canvas.focused.getSnapshot()?.componentId
      const tree = tabId === undefined ? undefined : tabs.menuTree(tabId)
      return tree === undefined || tabId === undefined ? undefined : commandRows(tabs.selectedIn(tabId), tree, t)
    },
    failed: (words) => { ctx.contextMenus.notify(words, false) },
  })
  for (const command of commands) ctx.effect(() => ctx.shortcuts.register(command), `component-files: ${command.id}`)
  const type: CanvasComponentType<FilesKind> = {
    kind: FILES_KIND, implementation: FILES_IMPLEMENTATION, label: () => t('kind'), plugin: PLUGIN,
    order: GRID_ORDER, defaultSize: DEFAULT_SIZE, minSize: MIN_SIZE,
    // The directory is on the computer the card is on; the tab records which one, for when cards can be on others.
    host: 'per-host', multiple: true, state: filesStateSchema,
    accepts: {
      [CHAT_SCENES.folder]: ({ directory }) => isAbsoluteWorkspacePath(directory) ? { directory } : undefined,
    },
    start: ({ near }) => stateBeside(ctx.canvas, near),
    title: ({ state }) => derived([ctx.locale], () => state.directory === undefined
      ? t('kind')
      // The root of a disk has no name of its own.
      : workspaceTitleOf(state.directory) || state.directory),
    tabMenu: ({ id }) => {
      const tree = tabs.menuTree(id)
      return tree === undefined ? [] : tabMenuItems(tabRows(tree, t))
    },
  }
  ctx.effect(() => ctx.canvas.registerType(type), 'component-files: kind')
  const cardDrops = new CardDrops({
    canvas: ctx.canvas, drag, trees: tabs, chooser: () => chats.getSnapshot()?.current, terminals: () => terminal.getSnapshot(),
    refuse: (words) => { ctx.contextMenus.notify(words, false) }, t,
  })
  ctx.effect(() => cardDrops.follow(window), 'component-files: drags over other cards')
  const injected: FilesInjected = { files, trees, tabs, editor, search, clipboard, kept, drag, facts,
    pickFolder: async (startPath) => {
      const picked = await filePicker.getSnapshot()?.pick({
        mode: 'directory', title: t('picker.title'), confirmLabel: t('picker.confirm'), rememberKey: 'files',
        ...startPath === undefined ? {} : { startPath },
      })
      return picked?.paths[0]
    },
    home: () => ctx.remote.$host.home }
  ctx.effect(() => ctx.slots.inject('canvas.component.body', () => ctx.slots.register({
    name: 'canvas.component.body', key: FILES_IMPLEMENTATION, locale: LOCALE, inject: () => injected,
  }, FilesTab)), 'component-files: body')
  ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: SETTINGS_SECTION, order: 40, locale: LOCALE, label: () => t('settings.title'),
    inject: () => ({ change: (change: Partial<TreeSettings>) => { kept.changeSettings(change) }, hooks: { settings: kept.settings } }),
  }, FilesSettings)), 'component-files: settings')
}

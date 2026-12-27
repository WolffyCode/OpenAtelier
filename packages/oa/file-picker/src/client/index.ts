/**
 * The browser half of the file picker: `ctx.filePicker`, and the one dialog it opens over the window.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@openatelier/component-files/remote'
import remote from '@openatelier/file-picker/remote'
import type {} from '@openatelier/hosts/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import { FILE_PICKER_SERVICE } from '../contract.ts'
import { capsOf, pickerKeyFor, type DialogControls, type PickerKeyName } from './keys.ts'
import { dictionaries } from './locales.ts'
import { PICKER_MENU_TARGET, pickerMenu } from './menu.ts'
import { HostFiles, type PickerRemotes } from './model/host-files.ts'
import { PickerMemory } from './model/memory.ts'
import { FilePicking } from './service.ts'
import { FilePickerOverlay, type FilePickerInjected } from './view/FilePickerOverlay.tsx'
import { PICKER_MODAL } from './view/PickerDialog.tsx'

/** The copy namespace of the picker. */
const LOCALE = 'oaFilePicker'

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/file-picker'

/** Services required to be asked and to mount the Host half. */
export const inject = ['slots', 'locale', 'contextMenus', 'shortcuts', 'remote', 'hosts']

/** The Host's side while the picker's scope is there. */
function remotesOf(ctx: Context, closing: AbortSignal): PickerRemotes {
  const { workspaceFiles, fileChanges, filePlaces, desktopFiles } = ctx.remote
  return {
    workspaceFiles, fileChanges, filePlaces,
    reveal: async (path) => {
      const result = await desktopFiles.open({ path, action: 'reveal' }, closing)
      if (!result.ok) throw result.error
    },
  }
}

/** Offer the picker once the Host answers what it asks. */
function offer(ctx: Context): void {
  const closing = new AbortController()
  ctx.effect(() => () => { closing.abort() }, 'file-picker: file manager calls')
  const t = ctx.locale.bind(LOCALE)
  const { platform } = ctx.shortcuts
  const picking = new FilePicking({
    hostId: ctx.hosts.local,
    files: new HostFiles(remotesOf(ctx, closing.signal)),
    memory: new PickerMemory(window.localStorage),
    held: { current: undefined },
    copyWord: () => t('copyWord'),
    copyText: async (text) => {
      if (!await writeClipboard(text)) throw /* plain-error: The picker says that the path was not copied, whatever is thrown. */ new Error('the clipboard refused')
    },
  })
  const keyCaps = (key: PickerKeyName): readonly string[] => capsOf(key, ctx.shortcuts)
  let controls: DialogControls | undefined
  ctx.effect(() => ctx.shortcuts.registerModalKeys(PICKER_MODAL, (gesture, context) => {
    const picker = picking.open.getSnapshot()
    const shown = controls
    const isAsking = picker?.state.getSnapshot().taken !== undefined
    if (picker === undefined || shown === undefined || isAsking) return undefined
    const run = pickerKeyFor(gesture, context, platform)
    return run === undefined ? undefined : () => { run(picker, shown) }
  }), 'file-picker: keys')
  ctx.effect(() => ctx.contextMenus.register({
    id: PICKER_MENU_TARGET, target: PICKER_MENU_TARGET, order: 10,
    resolve: (value) => {
      const picker = picking.open.getSnapshot()
      return picker === undefined ? [] : pickerMenu(picker, value, { t, capsOf: keyCaps })
    },
  }), 'file-picker: menus')
  const injected: FilePickerInjected = {
    hooks: { openPicker: picking.open },
    capsOf: keyCaps,
    openMenu: (paths, at) => { ctx.contextMenus.open({ kind: PICKER_MENU_TARGET, value: { paths } }, at) },
    bindControls: (shown) => {
      controls = shown
      return () => { if (controls === shown) controls = undefined }
    },
  }
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: PICKER_MODAL, locale: LOCALE, inject: () => injected,
  }, FilePickerOverlay)), 'file-picker: dialog')
  ctx.effect(() => () => { picking.dispose() }, 'file-picker: open picker')
  ctx.effect(() => ctx.reflect.provide(FILE_PICKER_SERVICE, picking), 'file-picker: service')
}

/**
 * Offer the picker to every plugin.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'lucide/folder-open', color: 'graphite' })
  ctx.effect(() => ctx.locale.register(LOCALE, dictionaries), 'file-picker: locale')
  ctx.effect(() => {
    const mounting = ctx.remote.$mount(remote)
    mounting.catch((error: unknown) => { console.error('file picker: the Host half could not be mounted', error) })
    return async () => {
      const unmount = await mounting.catch(() => undefined)
      await unmount?.()
    }
  }, 'file-picker: host half')
  ctx.inject(['remote.workspaceFiles', 'remote.desktopFiles', 'remote.fileChanges', 'remote.filePlaces'], offer)
}

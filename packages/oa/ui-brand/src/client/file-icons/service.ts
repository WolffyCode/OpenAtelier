/**
 * The file icon themes there are, the one the user chose, and the provider that draws the application's file icons from
 * it. Material's tables and images are a chunk of their own, fetched when the service starts; until they are there an
 * icon is blank rather than another theme's.
 * @module
 */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { FileIconSource, FindFileIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  MATERIAL_THEME, type FileIconsService, type FileIconTheme, type FileIconThemeName,
} from './contract.ts'
import { finderOf } from './lookup.ts'

/** A plugin added a theme under an id that is taken. */
export const OA_FILE_ICON_THEME_EXISTS = 'OA_FILE_ICON_THEME_EXISTS'
/** Where the choice is kept, on the device. */
export const FILE_ICON_CHOICE_KEY = 'openatelier.file-icons.theme'

const MATERIAL_NAME: FileIconThemeName = { id: MATERIAL_THEME, label: 'Material' }
const BLANK_IMAGE = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E'
const findBlank: FindFileIcon = () => BLANK_IMAGE

/** A theme with the finder made from it. */
interface HeldTheme extends FileIconThemeName {
  readonly find: FindFileIcon
}

/** What {@link createFileIcons} makes. */
export interface FileIcons {
  readonly service: FileIconsService
  /** What the application's file icons are drawn from. */
  readonly source: FileIconSource
  /** Settles once Material is there, or could not be fetched. */
  readonly ready: Promise<void>
}

async function fetchMaterial(): Promise<HeldTheme> {
  const { MATERIAL_ICONS } = await import('./material-icons.ts')
  const tables = JSON.parse(MATERIAL_ICONS) as Omit<FileIconTheme, 'id' | 'label'>
  return { ...MATERIAL_NAME, find: finderOf({ ...MATERIAL_NAME, ...tables }) }
}

/**
 * Start with Material alone.
 * @param choice - where the chosen theme's id is kept.
 * @returns the service, the provider and when Material is there.
 */
export function createFileIcons(choice: SnapshotStore<unknown>): FileIcons {
  const held = createSnapshotStore<readonly HeldTheme[]>([{ ...MATERIAL_NAME, find: findBlank }])
  const names = createSnapshotStore<readonly FileIconThemeName[]>([MATERIAL_NAME])
  const setHeld = (next: readonly HeldTheme[]): void => {
    held.set(next)
    names.set(next.map(({ id, label }) => ({ id, label })))
  }
  const inForce = (): HeldTheme => {
    const chosen = held.getSnapshot().find(theme => theme.id === choice.getSnapshot())
    return chosen ?? held.getSnapshot()[0] as HeldTheme
  }
  const subscribe = (listener: () => void): (() => void) => {
    const releases = [held.subscribe(listener), choice.subscribe(listener)]
    return () => { for (const release of releases) release() }
  }
  const ready = fetchMaterial().then((material) => {
    setHeld([material, ...held.getSnapshot().slice(1)])
  }, (error: unknown) => {
    // The icons stay blank and everything beside them works, so the application goes on.
    console.error('file icons: Material could not be loaded', error)
  })
  return {
    ready,
    source: { getSnapshot: () => inForce().find, subscribe },
    service: {
      themes: names,
      current: { getSnapshot: () => inForce().id, subscribe },
      choose: (id) => { choice.set(id) },
      register(theme) {
        if (held.getSnapshot().some(({ id }) => id === theme.id)) {
          throw new HarnessError(`file icons: a theme "${theme.id}" is there already`, OA_FILE_ICON_THEME_EXISTS)
        }
        const added: HeldTheme = { id: theme.id, label: theme.label, find: finderOf(theme) }
        setHeld([...held.getSnapshot(), added])
        return () => { setHeld(held.getSnapshot().filter(each => each !== added)) }
      },
    },
  }
}

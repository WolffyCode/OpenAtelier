/**
 * The file icon themes there are, the one the user chose, and the provider that draws the application's file icons from
 * it. Material's tables and images are a chunk of their own, fetched when the first icon is drawn from them; until they
 * are there an icon is blank rather than another theme's, and if they never come the icons of `FileTypeIcon` are drawn.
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
const findNothing: FindFileIcon = () => undefined

/** A theme with the finder made from it. */
interface HeldTheme extends FileIconThemeName {
  readonly find: FindFileIcon
}

/** What {@link createFileIcons} makes. */
export interface FileIcons {
  readonly service: FileIconsService
  /** What the application's file icons are drawn from. */
  readonly source: FileIconSource
  /** Fetch Material now rather than with its first icon; settles once it is there, or could not be fetched. */
  readonly loadMaterial: () => Promise<void>
}

async function fetchMaterial(): Promise<HeldTheme> {
  const { MATERIAL_ICONS } = await import('./material-icons.ts')
  const tables = JSON.parse(MATERIAL_ICONS) as Omit<FileIconTheme, 'id' | 'label'>
  return { ...MATERIAL_NAME, find: finderOf({ ...MATERIAL_NAME, ...tables }) }
}

/**
 * Start with Material alone.
 * @param choice - where the chosen theme's id is kept.
 * @param fetchTheme - fetches Material.
 * @returns the service, the provider and what fetches Material.
 */
export function createFileIcons(choice: SnapshotStore<unknown>, fetchTheme: () => Promise<HeldTheme> = fetchMaterial): FileIcons {
  const findWhileComing: FindFileIcon = () => {
    void loadMaterial()
    return BLANK_IMAGE
  }
  const held = createSnapshotStore<readonly HeldTheme[]>([{ ...MATERIAL_NAME, find: findWhileComing }])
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
  const setMaterial = (find: FindFileIcon): void => { setHeld([{ ...MATERIAL_NAME, find }, ...held.getSnapshot().slice(1)]) }
  let loading: Promise<void> | undefined
  const loadMaterial = (): Promise<void> => {
    loading ??= fetchTheme().then(({ find }) => { setMaterial(find) }, (error: unknown) => {
      // The application goes on with the icons it is built with.
      console.error('file icons: Material could not be loaded', error)
      setMaterial(findNothing)
    })
    return loading
  }
  return {
    loadMaterial,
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

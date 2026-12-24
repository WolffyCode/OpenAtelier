/** The hosts this device knows, with the name, picture and color the user gave each, kept in this browser's storage. */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { HOST_ICONS, type HostEntry, type HostId, type HostLook } from '../contract.ts'

/** Where this device keeps what the user changed. */
export const LOOKS_KEY = 'openatelier.hosts'

const DEFAULT_LOOK = { icon: 'laptop', color: 'sky' } as const satisfies Omit<HostLook, 'name'>

/** A host before the user changed anything about it. */
export type KnownHost = Omit<HostEntry, 'icon' | 'color'>

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function readText(stored: unknown): string | undefined {
  return typeof stored === 'string' && stored.trim() !== '' ? stored : undefined
}

/** Read what was kept for a host; anything that is not a look any more is passed over. */
function readLook(stored: unknown): Partial<HostLook> {
  if (!isRecord(stored)) return {}
  const name = readText(stored.name)
  const icon = HOST_ICONS.find(candidate => candidate === stored.icon)
  const color = readText(stored.color)
  return {
    ...name === undefined ? {} : { name }, ...icon === undefined ? {} : { icon }, ...color === undefined ? {} : { color },
  }
}

/** The host list of one window. */
export class HostList {
  readonly entries: HostObservable<readonly HostEntry[]>
  private readonly shown: SnapshotStore<readonly HostEntry[]>
  private readonly looks = createSnapshotStore<unknown>({}, { flush: 'sync', persist: { name: LOOKS_KEY } })

  /** @param known - the hosts, the window's own first. */
  constructor(private readonly known: readonly KnownHost[]) {
    this.shown = createSnapshotStore(this.read(), { flush: 'sync' })
    this.entries = this.shown
  }

  /**
   * Change how a host is known.
   * @param hostId - the host.
   * @param change - what changes; a blank name changes nothing.
   */
  relabel(hostId: HostId, change: Partial<HostLook>): void {
    const looks = this.looks.getSnapshot()
    const kept = isRecord(looks) ? looks : {}
    const name = change.name?.trim()
    const { name: _asTyped, ...others } = change
    const look = { ...readLook(kept[hostId]), ...others, ...name === undefined || name === '' ? {} : { name } }
    this.looks.set({ ...kept, [hostId]: look })
    this.shown.set(this.read())
  }

  private read(): readonly HostEntry[] {
    const looks = this.looks.getSnapshot()
    return this.known.map(host => ({ ...DEFAULT_LOOK, ...host, ...readLook(isRecord(looks) ? looks[host.id] : undefined) }))
  }
}

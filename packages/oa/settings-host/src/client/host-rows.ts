/** The hosts together with how the link to each does, as one value. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { HostEntry, HostLinkStatus, HostsService, HostStatusService } from '@openatelier/hosts/client/contract'

/** One host as it is now. */
export interface HostRow extends HostEntry {
  readonly status: HostLinkStatus
}

/** A host this window has no link to. */
const NO_LINK: HostLinkStatus = { state: 'failed', since: 0, atStart: true }

/** The hosts of one window. */
export class HostRows {
  readonly view: HostObservable<readonly HostRow[]>
  private readonly rows: ValueSource<readonly HostRow[]>
  private releases: readonly (() => void)[] = []

  /**
   * @param hosts - the hosts there are.
   * @param links - the links to them.
   */
  constructor(private readonly hosts: Pick<HostsService, 'list'>, private readonly links: Pick<HostStatusService, 'of'>) {
    this.rows = new ValueSource(this.read())
    this.view = this.rows
  }

  /**
   * Follow the list and the link of every host in it.
   * @returns stop following.
   */
  follow(): () => void {
    const update = (): void => { this.rows.set(this.read()) }
    const releaseLinks = (): void => { for (const release of this.releases) release() }
    const followLinks = (): void => {
      releaseLinks()
      this.releases = this.hosts.list.getSnapshot().flatMap(({ id }) => this.links.of(id)?.status.subscribe(update) ?? [])
      update()
    }
    const releaseList = this.hosts.list.subscribe(followLinks)
    followLinks()
    return () => {
      releaseList()
      releaseLinks()
    }
  }

  private read(): readonly HostRow[] {
    return this.hosts.list.getSnapshot().map(host => ({ ...host, status: this.links.of(host.id)?.status.getSnapshot() ?? NO_LINK }))
  }
}

/**
 * The application's own notice about the link to the backend (G8, S16 三～五): one notice per drop, changed as the link
 * moves. Dropped, it tells (「后台断开了」「正在重连」「第 2 次 · 4 秒后再试」: title, what, summary); 2 minutes without
 * getting through, the same notice asks for the user (「连不上后台」「试了 2 分钟」), with 「重试」 and, in the desktop
 * application, 「重启后台」; through again, it goes and a note 「后台」「重新连上了」 stays under 「软件和后台」. A link that
 * never got through is the startup screen's, not a notice's.
 * @module
 */
import type { HostLink, HostLinkStatus } from '@openatelier/hosts/client/contract'
import type { NoticeAction, NoticeActionEvent, NoticeChannel, NoticeKind } from '../contract.ts'

/** The part of the application the link notices are recorded from. */
export const HOST_NOTICE_SOURCE = '@openatelier/hosts'

const LINK_NOTICE_ID = 'link'
const RETRY_ACTION = 'retry'
const RESTART_ACTION = 'restart'
const BACK_GROUP = 'back'
const MS_PER_SECOND = 1000

/** The words of the link notices, in the window's language. */
export interface HostNoticeCopy {
  readonly title: string
  readonly lost: string
  readonly retrying: string
  readonly nextAttempt: (attempt: number, seconds: number) => string
  readonly unreachable: string
  readonly unreachableFor: string
  readonly retry: string
  readonly restart: string
  readonly back: string
  /** What the settings call the link notice. */
  readonly listed: string
}

/**
 * @param copy - the words.
 * @returns the two kinds: the link (it may come to need the user) and its coming back (only recorded).
 */
function hostKinds(copy: () => HostNoticeCopy): readonly NoticeKind[] {
  return [
    {
      kind: 'app.host.link', level: 'action', icon: 'oi/general/remote', tone: 'muted',
      defaultEvent: () => copy().lost, listed: () => ({ name: copy().listed }),
    },
    { kind: 'app.host.back', level: 'quiet', icon: 'oi/general/remote', tone: 'muted', defaultEvent: () => copy().back },
  ]
}

/** The link notices, kept in step with the link to the backend. */
export class HostNotices {
  /** The level the link notice was last posted at; undefined while there is none. */
  private shown: 'info' | 'action' | undefined
  private hasConnected = false

  /**
   * @param channel - the application's channel to the notices.
   * @param link - the link to the backend this window runs on.
   * @param copy - the words.
   */
  constructor(private readonly channel: NoticeChannel, private readonly link: HostLink, private readonly copy: () => HostNoticeCopy) {}

  /** @returns stop following the link, and take the kinds and the button handler away. */
  follow(): () => void {
    const releaseKinds = hostKinds(this.copy).map(kind => this.channel.registerKind(kind))
    const releaseActions = this.channel.onAction((event) => { this.press(event) })
    const releaseLink = this.link.status.subscribe(() => { this.update() })
    this.update()
    return () => {
      releaseLink()
      releaseActions()
      for (const release of releaseKinds) release()
    }
  }

  private update(): void {
    const status = this.link.status.getSnapshot()
    if (status.state === 'connected') {
      this.connected(status.since)
      return
    }
    if (!this.hasConnected) return
    if (status.state === 'failed') {
      this.unreachable()
      return
    }
    this.reconnecting(status)
  }

  private connected(since: number): void {
    const wasDown = this.shown !== undefined
    this.hasConnected = true
    if (!wasDown) return
    this.shown = undefined
    this.channel.withdraw(LINK_NOTICE_ID)
    const copy = this.copy()
    this.channel.post({ id: `back/${String(since)}`, kind: 'app.host.back', title: copy.title, groupKey: BACK_GROUP })
  }

  /** Dropped and retrying: news, said once; the attempt and its time change the same notice without rolling it again. */
  private reconnecting(status: Extract<HostLinkStatus, { state: 'starting' | 'reconnecting' }>): void {
    const copy = this.copy()
    const isAttemptKnown = status.attempt !== undefined && status.nextAt !== undefined
    const seconds = Math.max(0, Math.ceil(((status.nextAt ?? 0) - Date.now()) / MS_PER_SECOND))
    const said = { level: 'info' as const, title: copy.lost, event: copy.retrying, actions: [] }
    const notice = isAttemptKnown ? { ...said, summary: copy.nextAttempt(status.attempt ?? 0, seconds) } : said
    if (this.shown === undefined) {
      this.channel.post({ id: LINK_NOTICE_ID, kind: 'app.host.link', ...notice })
    } else {
      // Back from 「连不上」 after 「重试」: it counts the 2 minutes again, as news (S16 四).
      this.channel.update(LINK_NOTICE_ID, notice)
    }
    this.shown = 'info'
  }

  /** 2 minutes without getting through: the same notice now needs the user, and rolls out amber. */
  private unreachable(): void {
    if (this.shown === 'action') return
    const copy = this.copy()
    const actions: NoticeAction[] = [{ id: RETRY_ACTION, label: copy.retry }]
    if (this.link.restart !== undefined) actions.push({ id: RESTART_ACTION, label: copy.restart })
    this.channel.post({
      id: LINK_NOTICE_ID, kind: 'app.host.link', level: 'action', title: copy.unreachable, event: copy.unreachableFor, actions,
    })
    this.shown = 'action'
  }

  private press(event: NoticeActionEvent): void {
    if (event.id !== LINK_NOTICE_ID) return
    if (event.actionId === RETRY_ACTION) this.link.reconnect()
    if (event.actionId === RESTART_ACTION) this.link.restart?.()
  }
}

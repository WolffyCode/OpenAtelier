/** The dot that says how the link to the host shown is doing. */
import type { HostLinkState } from '@openatelier/hosts/client/contract'
import css from './SettingsPanel.module.css'

/** The host whose settings are shown, as it is written. */
export interface ShownHost {
  readonly name: string
  readonly link: HostLinkState
  /** The link in words. */
  readonly status: string
}

/** Draw the dot; its words stand beside it or in a title.
 * @param props - the host.
 * @returns the dot.
 */
export function HostDot({ host }: { host: ShownHost }) {
  return <i className={css.dot} data-link={host.link} aria-hidden="true" />
}

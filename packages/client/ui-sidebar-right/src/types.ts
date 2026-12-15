/** Host settings projected to the browser sidebar. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Deployment policy for page commands. */
export interface SidebarRightConfig {
  /** Reserve window closing for the host, even before a handler registers. */
  hostPageCommands: Volatile<boolean>
}

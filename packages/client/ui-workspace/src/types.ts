/** Workspace navigation configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Live Workspace navigation preferences; the browser receives every field through its synced Config. */
export interface WorkspaceNavigationConfig {
  /** Recently viewed Sessions needing no attention kept loaded besides the main-view Session. */
  recentViewLimit: Volatile<number>
  /** Delegate navigation instead of restoring a main view on startup. */
  hostNavigation: Volatile<boolean>
  /** Maximum time a request can wait for the owner and catalogs. */
  hostNavigationTimeoutMs: Volatile<number>
}

/** Host settings projected to the browser. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Where the package draws files. */
export interface SidebarFilesConfig {
  /**
   * Browse files in the right Sidebar: its `files` page, the navigator beside previews, and the workspace command.
   * A deployment that draws `files.browser` on a surface of its own turns it off. Read once at activation.
   */
  sidebar: Volatile<boolean>
}

/**
 * Which workspace stands for no project: DSH keeps every Session in a workspace, and a conversation the user put in no
 * project is in the first-use one. The composer shows it as 「不放项目」, the conversation tree lists it under 「对话」;
 * both ask here. A pure fold, so a client bundle inlines it.
 * @module @openatelier/chat-composer-model/unassigned-workspace
 */
import { DEFAULT_WORKSPACE_DIRECTORY } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'

/**
 * Whether a workspace is the one for conversations in no project.
 * @param workspace - its directory and its stored title.
 * @returns true for the first-use workspace while it keeps its automatic title: renamed, it is a project like any other.
 */
export function isUnassignedWorkspace(workspace: { readonly path: string; readonly title: string }): boolean {
  const directory = workspace.path.replaceAll('\\', '/').replace(/\/+$/, '')
  const name = directory.slice(directory.lastIndexOf('/') + 1)
  return name === DEFAULT_WORKSPACE_DIRECTORY && workspace.title === DEFAULT_WORKSPACE_DIRECTORY
}

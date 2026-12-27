/** Workspace messages for the base picker, archive checks and recovery. */
const zh = {
  branchOccupied: '这个分支已经在当前项目中打开，请使用已有的目录。',
  checkoutNote: '这个分支要是在别的地方开着，会从它开一个新分支。',
  missingSource: '找不到来源对话，无法确定从哪个分支新开工作区。',
  local: (name: string) => `${name}（本地）`,
  branchOff: (name: string) => `从 ${name} 开新分支`,
  checkout: (name: string) => `用 ${name}`,
  changes: (files: number, additions: number, deletions: number) =>
    `${files} 个没提交的文件会丢，找不回来（加 ${additions} 行，减 ${deletions} 行）。`,
  keepBranch: (branch: string) => `分支 ${branch} 留着。`,
  running: (count: number) => `${count} 个还在跑的 agent 会停。`,
  contents: (entries: number) => `文件夹里的 ${entries} 样东西会永久删掉。`,
  unchecked: (message: string) => `没查出来会丢什么：${message}`,
  missingCheck: '后台没有返回检查结果。',
  leftBehind: (reason: string) => `文件夹没删掉：${reason}`,
  restore: (branch: string | null) => branch
    ? `独立工作区已经删掉。取消归档会从分支 ${branch} 再建一份。`
    : '独立工作区已经删掉。取消归档会再建一份。',
  recreate: '原来的文件夹已经删掉，会建一个空的。',
  project_not_found: '项目已经从软件里移除，恢复不了。',
  project_directory_missing: '原来的项目文件夹不在了，恢复不了。',
  workspace_directory_missing: '这个目录不在了，恢复不了。',
}

const en: typeof zh = {
  branchOccupied: 'This branch is already open in this project. Use the existing directory.',
  checkoutNote: 'If this branch is checked out elsewhere, a new branch will be created from it.',
  missingSource: 'The source conversation is missing. Cannot determine the branch for the new worktree.',
  local: name => `${name} (local)`,
  branchOff: name => `Branch off ${name}`,
  checkout: name => `Use ${name}`,
  changes: (files, additions, deletions) =>
    `Uncommitted changes in ${files} files will be permanently lost (${additions} lines added, ${deletions} removed). `,
  keepBranch: branch => `Branch ${branch} will be kept.`,
  running: count => `Running agents that will stop: ${count}.`,
  contents: entries => `Items permanently deleted from this folder: ${entries}.`,
  unchecked: message => `Could not check what will be lost: ${message}`,
  missingCheck: 'The host returned no inspection result.',
  leftBehind: reason => `Folder not deleted: ${reason}`,
  restore: branch => branch
    ? `The worktree was deleted. Unarchiving will recreate it from branch ${branch}.`
    : 'The worktree was deleted. Unarchiving will recreate it.',
  recreate: 'The original folder was deleted. An empty one will be created.',
  project_not_found: 'The project was removed from the app and cannot be restored.',
  project_directory_missing: 'The original project folder is missing. Recovery is unavailable.',
  workspace_directory_missing: 'The directory is missing. Recovery is unavailable.',
}

export const workspaceLocales = { zh, en }
export type WorkspaceWords = typeof zh

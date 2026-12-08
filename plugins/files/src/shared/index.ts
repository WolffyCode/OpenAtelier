// 目录树插件自己记的东西（需求 0115）：存在本机 host 的 state/openatelier.files/ 下，重开页面、换个窗口都还在。
// 最多几条、怎么去重这些规矩归用它们的模型：最近打开的文件夹在 client/models/recent-folders.ts，最近打开的文件在
// client/models/recent-files.ts
import { defineState, fsFoundItemSchema, z, type StateDefinition } from '@openatelier/sdk';

const recentFolderSchema = z.object({
  path: z.string().min(1),
  name: z.string().min(1),
  /** 什么时候打开的（ISO 时间）。 */
  openedAt: z.string().min(1),
});

/** 一个最近打开的文件夹：本机上的路径、显示的名字（host 给的）、什么时候打开的。 */
export type RecentFolder = z.output<typeof recentFolderSchema>;

/** 最近打开的文件夹（需求 0087），新的在前：目录树卡没打开文件夹时列出来。 */
export const recentFoldersState = defineState({
  name: 'recent-folders',
  version: 1,
  schema: z.array(recentFolderSchema).default([]),
});

const recentFilesOfFolderSchema = z.object({
  /** 打开的文件夹（目录树卡打开的那个）的路径。 */
  root: z.string().min(1),
  /** 在它里面最近打开的文件，新的在前；跟 ⌘P 找到的一项一个样子，命中位置是空的。 */
  files: z.array(fsFoundItemSchema),
});

/** 一个文件夹里最近打开的文件。 */
export type RecentFilesOfFolder = z.output<typeof recentFilesOfFolderSchema>;

/** 最近打开的文件（需求 0092），按打开的文件夹分开记，最近用过的文件夹在前：⌘P 空着时列出来、有字时对上的排最前。 */
export const recentFilesState = defineState({
  name: 'recent-files',
  version: 1,
  schema: z.array(recentFilesOfFolderSchema).default([]),
});

/** 这个插件的状态；host 按它登记。 */
export const states: readonly StateDefinition[] = [recentFoldersState, recentFilesState];

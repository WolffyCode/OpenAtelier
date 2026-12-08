// 目录树插件自己记的东西（需求 0115）：存在本机 host 的 state/openatelier.files/ 下，重开页面、换个窗口都还在。
// 最多几条、怎么去重这些规矩归用它的模型（client/models/recent-folders.ts）
import { defineState, z } from '@openatelier/sdk';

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

/** 这个插件的状态；host 按它登记。 */
export const states = [recentFoldersState];

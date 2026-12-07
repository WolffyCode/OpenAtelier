import { z, type CommandImplementations, type CommandSpecs } from '@openatelier/sdk';
import type { FileTreeState } from './tree-state.ts';

const emptyInput = z.object({});
const emptyOutput = z.object({});
const pathSchema = z.string().min(1);
const placementSchema = z.enum(['rule', 'new-card']);

/** 目录树模型的命令。 */
export const TREE_COMMANDS = {
  openFolder: {
    input: z.object({ path: pathSchema.optional() }),
    output: emptyOutput,
    describe:
      '在这张卡里显示一个文件夹：给了路径就打开本机上的这个文件夹，没给就弹文件选择器选（取消就什么都不变）',
    visibility: 'public',
    risk: 'safe',
  },
  refresh: {
    input: emptyInput,
    output: emptyOutput,
    describe: '重读所有看得见的展开着的文件夹',
    visibility: 'public',
    risk: 'read',
  },
  collapseAll: {
    input: emptyInput,
    output: emptyOutput,
    describe: '收起所有文件夹',
    visibility: 'public',
    risk: 'safe',
  },
  setExpanded: {
    input: z.object({ path: pathSchema, isExpanded: z.boolean() }),
    output: emptyOutput,
    describe: '展开或收起一个文件夹',
    visibility: 'internal',
    risk: 'safe',
  },
  clickRow: {
    input: z.object({ path: pathSchema, isToggle: z.boolean(), isRange: z.boolean() }),
    output: emptyOutput,
    describe: '点了一行：只选它；按着 ⌘ 加选或去掉，按着 ⇧ 连选',
    visibility: 'internal',
    risk: 'safe',
  },
  openRow: {
    input: z.object({ path: pathSchema, placement: placementSchema }),
    output: emptyOutput,
    describe: '打开一行：文件打开到看文件的卡（new-card 时新开一张），文件夹展开或收起',
    visibility: 'internal',
    risk: 'safe',
  },
  openFocused: {
    input: z.object({ placement: placementSchema }),
    output: emptyOutput,
    describe: '打开键盘停着的那一行，跟 openRow 一样',
    visibility: 'internal',
    risk: 'safe',
  },
  moveFocusBy: {
    input: z.object({ offset: z.number().int(), isExtend: z.boolean() }),
    output: emptyOutput,
    describe: '键盘往上（负数）或往下走几行；isExtend（按着 ⇧）时连选',
    visibility: 'internal',
    risk: 'safe',
  },
  moveFocusTo: {
    input: z.object({ edge: z.enum(['first', 'last']), isExtend: z.boolean() }),
    output: emptyOutput,
    describe: '键盘走到第一行或最后一行',
    visibility: 'internal',
    risk: 'safe',
  },
  expandOrEnter: {
    input: emptyInput,
    output: emptyOutput,
    describe: '→：键盘停着的文件夹收起着就展开，已经展开就走到它的第一项',
    visibility: 'internal',
    risk: 'safe',
  },
  collapseOrLeave: {
    input: emptyInput,
    output: emptyOutput,
    describe: '←：键盘停着的文件夹展开着就收起，否则走到它的上一级',
    visibility: 'internal',
    risk: 'safe',
  },
  openSearch: {
    input: emptyInput,
    output: emptyOutput,
    describe: '打开 ⌘F 搜索：文件夹名那一行变成搜索框（需求 0078）',
    visibility: 'public',
    risk: 'read',
  },
  setSearchQuery: {
    input: z.object({ query: z.string() }),
    output: emptyOutput,
    describe: '改搜索框里的字：在整个文件夹里按名字找，树里只留对上的和它们的上级；空了树照原样',
    visibility: 'internal',
    risk: 'read',
  },
  setSearchContiguous: {
    input: z.object({ isContiguous: z.boolean() }),
    output: emptyOutput,
    describe: '开关连续匹配：开着时只认连着出现的字',
    visibility: 'internal',
    risk: 'read',
  },
  closeSearch: {
    input: emptyInput,
    output: emptyOutput,
    describe: '退出搜索：树回到原来的样子，键盘停着的那一项在树里展开上级、选中、滚到眼前',
    visibility: 'internal',
    risk: 'safe',
  },
  revealDone: {
    input: emptyInput,
    output: emptyOutput,
    describe: '界面已经把要滚到眼前的那一行滚过去了',
    visibility: 'internal',
    risk: 'safe',
  },
  typeToFind: {
    input: z.object({ typed: z.string().min(1) }),
    output: emptyOutput,
    describe:
      '打字定位：在看得见的行里，从键盘停着的那一行往下找名字开头对上的（没有就找含这段字的），选中它',
    visibility: 'internal',
    risk: 'safe',
  },
} as const satisfies CommandSpecs;

/** 目录树模型各条命令的实现。 */
export type TreeCommands = CommandImplementations<FileTreeState, typeof TREE_COMMANDS>;

import { z, type CommandImplementations, type CommandSpecs } from '@openatelier/sdk';
import type { FileTreeState } from './tree-state.ts';

const emptyInput = z.object({});
const emptyOutput = z.object({});
const pathSchema = z.string().min(1);
const placementSchema = z.enum(['rule', 'new-card']);

/**
 * 目录树模型的命令。风险按对应用里的东西有什么影响定，只读窗口只按它拦（需求 0122）：只动「怎么看」的（展开收起、
 * 选中、移动焦点、搜索）是 read，展开了哪些存进页签内容也一样，只读窗口里改了不存，不吃亏。
 */
export const TREE_COMMANDS = {
  openFolder: {
    input: z.object({ path: pathSchema.optional() }),
    output: emptyOutput,
    describe:
      '在这张卡里显示一个文件夹：给了路径就打开本机上的这个文件夹，没给就弹文件选择器选（取消就什么都不变）',
    visibility: 'public',
    // 换的是这个页签显示哪个文件夹，还记进最近打开的：只读窗口里换了没存下来，用户会以为丢了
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
    risk: 'read',
  },
  setExpanded: {
    input: z.object({ path: pathSchema, isExpanded: z.boolean() }),
    output: emptyOutput,
    describe: '展开或收起一个文件夹',
    visibility: 'internal',
    risk: 'read',
  },
  clickRow: {
    input: z.object({ path: pathSchema, isToggle: z.boolean(), isRange: z.boolean() }),
    output: emptyOutput,
    describe: '点了一行：只选它；按着 ⌘ 加选或去掉，按着 ⇧ 连选',
    visibility: 'internal',
    risk: 'read',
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
    risk: 'read',
  },
  moveFocusTo: {
    input: z.object({ edge: z.enum(['first', 'last']), isExtend: z.boolean() }),
    output: emptyOutput,
    describe: '键盘走到第一行或最后一行',
    visibility: 'internal',
    risk: 'read',
  },
  expandOrEnter: {
    input: emptyInput,
    output: emptyOutput,
    describe: '→：键盘停着的文件夹收起着就展开，已经展开就走到它的第一项',
    visibility: 'internal',
    risk: 'read',
  },
  collapseOrLeave: {
    input: emptyInput,
    output: emptyOutput,
    describe: '←：键盘停着的文件夹展开着就收起，否则走到它的上一级',
    visibility: 'internal',
    risk: 'read',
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
    risk: 'read',
  },
  revealDone: {
    input: emptyInput,
    output: emptyOutput,
    describe: '界面已经把要滚到眼前的那一行滚过去了',
    visibility: 'internal',
    risk: 'read',
  },
  typeToFind: {
    input: z.object({ typed: z.string().min(1) }),
    output: emptyOutput,
    describe:
      '打字定位：在看得见的行里，从键盘停着的那一行往下找名字开头对上的（没有就找含这段字的），选中它',
    visibility: 'internal',
    risk: 'read',
  },
  beginCreate: {
    input: z.object({ isFolder: z.boolean(), near: pathSchema.optional() }),
    output: emptyOutput,
    describe:
      '新建文件或文件夹（需求 0079）：在 near 那一行（没给就是键盘停着的那一行）是文件夹时建在它里面、是文件时建在它旁边，多一行名字框；名字里写 a/b/c.ts 中间的文件夹一起建',
    visibility: 'public',
    risk: 'privileged',
  },
  beginRename: {
    input: z.object({ path: pathSchema.optional() }),
    output: emptyOutput,
    describe: '改名：path 那一行（没给就是键盘停着的那一行）的名字变成名字框',
    visibility: 'public',
    risk: 'privileged',
  },
  setEditingName: {
    input: z.object({ name: z.string() }),
    output: emptyOutput,
    describe: '名字框里的字变了：当场查能不能用（带不能用的字、重名）',
    visibility: 'internal',
    // 进名字框的 beginCreate、beginRename 和落定的 commitEditing 才是 privileged，中间只动名字框
    risk: 'read',
  },
  commitEditing: {
    input: z.object({ isLeaving: z.boolean().optional() }),
    output: emptyOutput,
    describe:
      '定下名字框里的名字：新建或改名；名字不能用时留着名字框、标出为什么。isLeaving 是点了别处：名字不能用就不要了',
    visibility: 'internal',
    risk: 'privileged',
  },
  cancelEditing: {
    input: emptyInput,
    output: emptyOutput,
    describe: '不要名字框了：新建的不建，改名的不改',
    visibility: 'internal',
    risk: 'read',
  },
  trashSelected: {
    input: emptyInput,
    output: emptyOutput,
    describe: '把选中的移到废纸篓（软件里没有找不回来的删除）',
    visibility: 'public',
    risk: 'destructive',
  },
  revealInFileManager: {
    input: z.object({ path: pathSchema.optional() }),
    output: emptyOutput,
    describe: '在这台电脑的文件管理器里显示 path 那一项（没给就是键盘停着的那一行，Mac 上是访达）',
    visibility: 'public',
    risk: 'read',
  },
  copyPaths: {
    input: z.object({ form: z.enum(['absolute', 'relative']), path: pathSchema.optional() }),
    output: emptyOutput,
    describe:
      '把路径写进系统剪贴板，几项就一行一个；relative 是相对打开的文件夹的。给了 path（右键的那一行）：它在选中里拷整个选中，不在就只拷它；没给拷选中的。写不进去时顶上说为什么',
    visibility: 'internal',
    // 只改系统剪贴板，不改应用里的东西：只读窗口里也能拷
    risk: 'read',
    runsInGesture: true,
  },
  dismissNotice: {
    input: emptyInput,
    output: emptyOutput,
    describe: '关掉顶上「没能新建、改名、移到废纸篓、拷贝路径」这类提示',
    visibility: 'internal',
    risk: 'read',
  },
  copySelected: {
    input: emptyInput,
    output: emptyOutput,
    describe: '拷贝（需求 0083）：把选中的项记进这张卡的剪贴板，贴的时候拷一份',
    visibility: 'public',
    // 只记下要拷、要剪的东西，真正改文件的是 paste
    risk: 'read',
  },
  cutSelected: {
    input: emptyInput,
    output: emptyOutput,
    describe: '剪切：把选中的项记进这张卡的剪贴板，贴的时候挪过去；贴之前它们画淡一点',
    visibility: 'public',
    risk: 'read',
  },
  clearCut: {
    input: emptyInput,
    output: emptyOutput,
    describe: '不剪切了：剪贴板里是剪切的就清掉',
    visibility: 'internal',
    risk: 'read',
  },
  paste: {
    input: z.object({
      shouldMove: z.boolean(),
      copyWord: z.string().min(1),
      near: pathSchema.optional(),
    }),
    output: emptyOutput,
    describe:
      '粘贴：把剪贴板里的放进 near 那一行（没给就是键盘停着的那一行）对着的文件夹；拷贝的拷一份、剪切的挪过来，shouldMove 时都挪；拷回原来的文件夹叫「名字 copyWord」；重名时停下，等 resolveConflict',
    visibility: 'public',
    risk: 'privileged',
  },
  dropItems: {
    input: z.object({
      paths: z.array(pathSchema).min(1),
      target: pathSchema,
      isCopy: z.boolean(),
      copyWord: z.string().min(1),
    }),
    output: emptyOutput,
    describe:
      '拖动放下：把这几项挪进 target 文件夹，isCopy 时拷一份；不能放进它们自己里面；重名时停下，等 resolveConflict',
    visibility: 'public',
    risk: 'privileged',
  },
  resolveConflict: {
    input: z.object({ choice: z.enum(['keepBoth', 'replace', 'stop']) }),
    output: emptyOutput,
    describe: '回答粘贴、拖动停下的重名：保留两者、替换（同名的那一项进废纸篓）、停止',
    visibility: 'public',
    risk: 'destructive',
  },
  undo: {
    input: emptyInput,
    output: emptyOutput,
    describe:
      '撤销上一步的新建、改名、挪、拷：新建的、拷出来的移到废纸篓，挪过的挪回去；移到废纸篓、替换过同名项的不能撤销',
    visibility: 'public',
    risk: 'privileged',
  },
  forgetRecentFolder: {
    input: z.object({ path: pathSchema }),
    output: emptyOutput,
    describe: '从「最近打开的文件夹」里去掉一个（需求 0087）；盘上的文件夹不动',
    visibility: 'public',
    risk: 'safe',
  },
  noteFocused: {
    input: emptyInput,
    output: emptyOutput,
    describe: '这张卡得到焦点了（需求 0092）：⌘P 先搜它打开的文件夹',
    visibility: 'internal',
    risk: 'read',
  },
} as const satisfies CommandSpecs;

/** 目录树模型各条命令的实现。 */
export type TreeCommands = CommandImplementations<FileTreeState, typeof TREE_COMMANDS>;

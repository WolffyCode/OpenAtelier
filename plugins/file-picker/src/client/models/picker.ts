import {
  defineModel,
  fsSortSchema,
  hostIdSchema,
  pickOptionsSchema,
  z,
  type CommandSpec,
  type Context,
} from '@openatelier/sdk';
import type { PickerMemory } from './picker-memory.ts';
import { PickerSession, type PickerParams } from './picker-session.ts';

// 选择器模型的类型 id，也是选择器弹层的 id
const PICKER_TYPE = 'openatelier.file-picker/picker';

const NO_INPUT = z.object({});
const NO_OUTPUT = z.void();

function command<Input extends z.ZodType>(
  describe: string,
  input: Input,
): CommandSpec<Input, typeof NO_OUTPUT> {
  return { input, output: NO_OUTPUT, describe, visibility: 'internal', risk: 'safe' };
}

export const pickerCommands = {
  enter: command(
    '进入一个目录；给了 select 时顺带选中里面的这一项',
    z.object({ path: z.string().min(1), select: z.string().min(1).optional() }),
  ),
  goUp: command('到上一级目录，选中刚才那个目录', NO_INPUT),
  goHome: command('回主目录', NO_INPUT),
  reload: command('重读当前目录', NO_INPUT),
  goBack: command('回到之前看的目录', NO_INPUT),
  goForward: command('返回之后再前进', NO_INPUT),
  click: command(
    '点一项：普通的点只选它，⌘ 点加上或去掉，⇧ 点连选（后两种只在选多个文件时）；点不中的项不做事',
    z.object({ path: z.string().min(1), gesture: z.enum(['single', 'toggle', 'range']) }),
  ),
  moveFocus: command(
    '方向键：走 delta 项（图标里上下走一行的格数），isExtending 是按着 ⇧ 扩选',
    z.object({ delta: z.number().int(), isExtending: z.boolean() }),
  ),
  clearSelection: command('什么都不选', NO_INPUT),
  typeAhead: command(
    '直接打字：跳到第一个以 0.8 秒内连着打的字开头的项；at 是打字的时刻（毫秒）',
    z.object({ key: z.string().min(1), at: z.number() }),
  ),
  open: command('打开焦点所在的项：目录进去，能选的文件交出去', NO_INPUT),
  expand: command('列表里展开焦点所在的文件夹', NO_INPUT),
  collapse: command('列表里收起焦点所在的文件夹，不是展开着的就回到它所在的那个文件夹', NO_INPUT),
  setExpanded: command(
    '列表里展开或收起一个文件夹',
    z.object({ path: z.string().min(1), isExpanded: z.boolean() }),
  ),
  enterColumn: command('分栏里进选中的文件夹那一列，选中它的第一项', NO_INPUT),
  leaveColumn: command('分栏里回上一列，选中刚才那个文件夹', NO_INPUT),
  setFilter: command(
    '换筛选：调用方给的第几个，null 是所有文件',
    z.object({ index: z.number().int().nullable() }),
  ),
  setQuery: command('改过滤词：按名字筛当前目录', z.object({ query: z.string() })),
  suggest: command(
    '问后台「这台电脑上其他位置」里名字像这段字的目录；空的、像路径的不问，后发的取消先发的',
    z.object({ input: z.string() }),
  ),
  lookUpPath: command(
    '看打的路径：在不在、上一级里以最后一段开头的目录；不是路径时清掉',
    z.object({ input: z.string() }),
  ),
  completePath: {
    input: z.object({ input: z.string() }),
    output: z.object({ text: z.string() }),
    describe: 'Tab：补全打的路径，补好的字写进搜索框',
    visibility: 'internal',
    risk: 'safe',
  },
  goToPath: {
    input: z.object({ input: z.string() }),
    output: z.object({ status: z.enum(['entered', 'not-found']) }),
    describe: '前往打的路径：目录进去，文件进它所在的目录并选中它；不在时不动',
    visibility: 'internal',
    risk: 'safe',
  },
  setView: command('换看法', z.object({ view: z.enum(['icons', 'list', 'columns']) })),
  setOrder: command('改排序；文件夹总在前面', z.object({ order: fsSortSchema })),
  setShowHidden: command('显示或藏起隐藏文件', z.object({ shouldShowHidden: z.boolean() })),
  switchHost: {
    input: z.object({ hostId: hostIdSchema }),
    output: z.object({ status: z.enum(['switched', 'locked']) }),
    describe: '换一台电脑，从这种用法在那台上次停的目录开始；锁了电脑时不做事',
    visibility: 'internal',
    risk: 'safe',
  },
  createFolder: {
    input: z.object({ name: z.string() }),
    output: z.discriminatedUnion('status', [
      z.object({ status: z.literal('created'), path: z.string() }),
      z.object({
        status: z.literal('rejected'),
        reason: z.enum(['not-allowed', 'not-ready', 'empty', 'invalid-character', 'taken']),
      }),
    ]),
    describe: '在当前目录里新建文件夹并选中它；调用方不允许、名字不能用、重名时不建',
    visibility: 'internal',
    risk: 'privileged',
  },
  confirm: {
    input: NO_INPUT,
    output: z.object({ status: z.enum(['confirmed', 'blocked']) }),
    describe: '按主按钮：交出选中的路径、关掉选择器；主按钮不可点时不做事',
    visibility: 'internal',
    risk: 'safe',
  },
  cancel: command('取消、关掉选择器', NO_INPUT),
} as const;

/**
 * 建选择器的模型（需求 0035）：当前目录、选中项、看法、过滤词，命令见 `pickerCommands`；数据都经 `ctx.fs`，交回结果经
 * `ctx.overlays`。`memory` 是插件装上时建的那一份，记上次停在哪、看法和排序。
 */
export function createPickerModel(memory: PickerMemory) {
  return defineModel({
    type: PICKER_TYPE,
    params: pickOptionsSchema,
    commands: pickerCommands,
    create(ctx: Context, params: PickerParams) {
      const session = new PickerSession({ ctx, params, memory });
      return {
        state: session.initialState(),
        commands: {
          enter: ({ path, select }, context) => session.enter(path, context, select),
          goUp: (_input, context) => session.goUp(context),
          goHome: (_input, context) => session.goHome(context),
          reload: (_input, context) => session.reload(context),
          goBack: (_input, context) => session.goBack(context),
          goForward: (_input, context) => session.goForward(context),
          click: ({ path, gesture }, context) => session.click({ id: path, gesture }, context),
          moveFocus: (input, context) => session.moveFocus(input, context),
          clearSelection: (_input, context) => session.clearSelection(context),
          typeAhead: (keystroke, context) => session.typeAhead(keystroke, context),
          open: (_input, context) => session.open(context),
          expand: (_input, context) => session.expand(context),
          collapse: (_input, context) => session.collapse(context),
          setExpanded: (change, context) => session.setExpanded(change, context),
          enterColumn: (_input, context) => session.enterColumn(context),
          leaveColumn: (_input, context) => session.goUp(context),
          setFilter: ({ index }, context) => session.setFilter(index, context),
          setQuery: ({ query }, context) => session.update(context, { query }),
          suggest: ({ input }, context) => session.suggest(input, context),
          lookUpPath: ({ input }, context) => session.lookUpPath(input, context),
          completePath: ({ input }, context) => session.completePath(input, context),
          goToPath: ({ input }, context) => session.goToPath(input, context),
          setView: ({ view }, context) => session.setPreference(context, { view }),
          setOrder: ({ order }, context) => session.setPreference(context, { order }),
          setShowHidden: ({ shouldShowHidden }, context) =>
            session.setPreference(context, { shouldShowHidden }),
          switchHost: ({ hostId }, context) => session.switchHost(hostId, context),
          createFolder: ({ name }, context) => session.createFolder(name, context),
          confirm: (_input, context) => session.confirm(context),
          cancel: () => session.cancel(),
        },
        start: (self) => {
          session.attach(self);
          session.start(self);
        },
      };
    },
  });
}

/** 选择器模型的定义类型，视图拿它取模型句柄的类型。 */
export type PickerModel = ReturnType<typeof createPickerModel>;

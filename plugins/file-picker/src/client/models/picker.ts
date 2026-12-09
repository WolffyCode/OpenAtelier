import {
  defineModel,
  fsIconSizeSchema,
  fsSortSchema,
  hostIdSchema,
  pickOptionsSchema,
  RemoteError,
  z,
  type Clipboard,
  type CommandImplementations,
  type CommandSpec,
  type Context,
} from '@openatelier/sdk';
import { pickerSizeSchema, pickerViewSchema } from '../../shared/index.ts';
import type { FileOperations } from './file-operations.ts';
import type { PickerClipboardSlot } from './picker-clipboard.ts';
import { PickerSession, type PickerParams, type PickerState } from './picker-session.ts';

// 选择器模型的类型 id，也是选择器弹层的 id
const PICKER_TYPE = 'openatelier.file-picker/picker';

const NO_INPUT = z.object({});
const NO_OUTPUT = z.void();
const PATH = z.string().min(1);
const PATHS = z.array(PATH);
const FAILURE = z.enum(['not-found', 'permission-denied', 'invalid', 'unavailable', 'failed']);
const SKIPPED = z.object({ status: z.literal('skipped') });
// 新建、改名的结果，见 file-operations.ts 的 NameOutcome
const NAME_OUTCOME = z.discriminatedUnion('status', [
  z.object({ status: z.literal('done'), path: PATH }),
  z.object({ status: z.literal('unchanged') }),
  z.object({
    status: z.literal('rejected'),
    reason: z.enum(['empty', 'invalid-character', 'taken']),
  }),
  z.object({ status: z.literal('failed'), reason: FAILURE }),
  SKIPPED,
]);
// 对几项一起做的事的结果，见 file-operations.ts 的 BatchOutcome
const BATCH_OUTCOME = z.discriminatedUnion('status', [
  z.object({ status: z.literal('done'), count: z.number().int().nonnegative() }),
  z.object({ status: z.literal('conflict') }),
  z.object({ status: z.literal('failed'), reason: FAILURE, name: z.string() }),
  SKIPPED,
]);
const COPY_OUTCOME = z.object({ status: z.enum(['copied', 'failed']) });

type Risk = CommandSpec['risk'];

function command<Input extends z.ZodType>(
  risk: Risk,
  describe: string,
  input: Input,
): CommandSpec<Input, typeof NO_OUTPUT> {
  return { input, output: NO_OUTPUT, describe, visibility: 'internal', risk };
}

// 风险按对应用里的东西有什么影响定（需求 0122）：换看的目录、选中、展开收起、筛选这些只动「怎么看」，是 read；换目录
// 只换看的、不记，停在哪由 confirm 记。看法、排序、隐藏文件、弹框大小记进插件状态下次照这个开，也是「怎么看」，是 read。
// 交出选中路径的 open、confirm 是这次选择的落定（confirm 还记下停在哪、最近选过的目录），调用方拿去改东西，是 safe
export const pickerCommands = {
  enter: command(
    'read',
    '进入一个目录；给了 select 时顺带选中里面的这一项',
    z.object({ path: z.string().min(1), select: z.string().min(1).optional() }),
  ),
  goUp: command('read', '到上一级目录，选中刚才那个目录', NO_INPUT),
  goToPlace: command(
    'read',
    '去一个常用位置：主目录、桌面、文稿、下载；这台电脑上没有的不动',
    z.object({ kind: z.enum(['home', 'desktop', 'documents', 'downloads']) }),
  ),
  reload: command('read', '重读当前目录', NO_INPUT),
  goBack: command('read', '回到之前看的目录', NO_INPUT),
  goForward: command('read', '返回之后再前进', NO_INPUT),
  click: command(
    'read',
    '点一项：普通的点只选它，⌘ 点加上或去掉，⇧ 点连选（后两种只在选多个文件时）；点不中的项不做事',
    z.object({ path: z.string().min(1), gesture: z.enum(['single', 'toggle', 'range']) }),
  ),
  moveFocus: command(
    'read',
    '方向键：走 delta 项（图标里上下走一行的格数），isExtending 是按着 ⇧ 扩选',
    z.object({ delta: z.number().int(), isExtending: z.boolean() }),
  ),
  clearSelection: command('read', '什么都不选', NO_INPUT),
  typeAhead: command(
    'read',
    '直接打字：跳到第一个以 0.8 秒内连着打的字开头的项；at 是打字的时刻（毫秒）',
    z.object({ key: z.string().min(1), at: z.number() }),
  ),
  open: command('safe', '打开焦点所在的项：目录进去，能选的文件交出去', NO_INPUT),
  expand: command('read', '列表里展开焦点所在的文件夹', NO_INPUT),
  collapse: command(
    'read',
    '列表里收起焦点所在的文件夹，不是展开着的就回到它所在的那个文件夹',
    NO_INPUT,
  ),
  setExpanded: command(
    'read',
    '列表里展开或收起一个文件夹',
    z.object({ path: z.string().min(1), isExpanded: z.boolean() }),
  ),
  enterColumn: command('read', '分栏里进选中的文件夹那一列，选中它的第一项', NO_INPUT),
  leaveColumn: command('read', '分栏里回上一列，选中刚才那个文件夹', NO_INPUT),
  setFilter: command(
    'read',
    '换筛选：调用方给的第几个，null 是所有文件',
    z.object({ index: z.number().int().nullable() }),
  ),
  setQuery: command('read', '改过滤词：按名字筛当前目录', z.object({ query: z.string() })),
  suggest: command(
    'read',
    '问后台「这台电脑上其他位置」里名字像这段字的目录；空的、像路径的不问，后发的取消先发的',
    z.object({ input: z.string() }),
  ),
  lookUpPath: command(
    'read',
    '看打的路径：在不在、上一级里以最后一段开头的目录；不是路径时清掉',
    z.object({ input: z.string() }),
  ),
  completePath: {
    input: z.object({ input: z.string() }),
    output: z.object({ text: z.string() }),
    describe: 'Tab：补全打的路径，补好的字写进搜索框',
    visibility: 'internal',
    risk: 'read',
  },
  goToPath: {
    input: z.object({ input: z.string() }),
    output: z.object({ status: z.enum(['entered', 'not-found']) }),
    describe: '前往打的路径：目录进去，文件进它所在的目录并选中它；不在时不动',
    visibility: 'internal',
    risk: 'read',
  },
  setView: command('read', '换看法', z.object({ view: pickerViewSchema })),
  setOrder: command('read', '改排序；文件夹总在前面', z.object({ order: fsSortSchema })),
  setShowHidden: command('read', '显示或藏起隐藏文件', z.object({ shouldShowHidden: z.boolean() })),
  setSize: command(
    'read',
    '记下拖出来的弹框大小，下次打开照这个大小；null 回到默认大小',
    z.object({ size: pickerSizeSchema.nullable() }),
  ),
  showTag: command(
    'read',
    '左栏点一个标签：内容区换成带它的项',
    z.object({ tag: z.string().min(1) }),
  ),
  leaveTag: command('read', '从标签的列表回到当前目录', NO_INPUT),
  showIcons: command(
    'read',
    '一处视图报上它此刻画着的项：哪一档图标、哪些路径（空的是不画了）；缺图标的分批问后台',
    z.object({ slot: z.string().min(1), size: fsIconSizeSchema, paths: PATHS }),
  ),
  switchHost: {
    input: z.object({ hostId: hostIdSchema }),
    output: z.object({ status: z.enum(['switched', 'locked']) }),
    describe: '换一台电脑，从这种用法在那台上次停的目录开始；锁了电脑时不做事',
    visibility: 'internal',
    risk: 'read',
  },
  createItem: {
    input: z.object({ kind: z.enum(['folder', 'file']), name: z.string() }),
    output: NAME_OUTCOME,
    describe: '在当前目录里新建文件夹或者空文件并选中它；名字不能用、重名时不建',
    visibility: 'internal',
    risk: 'privileged',
  },
  rename: {
    input: z.object({ path: PATH, name: z.string() }),
    output: NAME_OUTCOME,
    describe: '给显示着的一项改名，改好还选着它；没变、空的不发请求，重名、名字不能用时不改',
    visibility: 'internal',
    risk: 'privileged',
  },
  copyItems: command(
    'read',
    '把显示着的这几项记进选择器的剪贴板（拷贝或者剪切），换掉原来记的',
    z.object({ paths: PATHS, mode: z.enum(['copy', 'cut']) }),
  ),
  paste: {
    input: z.object({ shouldMove: z.boolean(), copyWord: z.string().min(1) }),
    output: BATCH_OUTCOME,
    describe:
      '把剪贴板里的贴到当前目录：拷贝的拷一份、剪切的挪过来，shouldMove 时都挪；贴回原来的目录时拷贝的叫「名字 copyWord」。重名时停下，等 resolveConflict',
    visibility: 'internal',
    risk: 'privileged',
  },
  resolveConflict: {
    input: z.object({ choice: z.enum(['keepBoth', 'replace', 'stop']) }),
    output: BATCH_OUTCOME,
    describe: '粘贴时重名的那一项怎么办：保留两者、替换，或者停止（后面的都不贴了）',
    visibility: 'internal',
    risk: 'destructive',
  },
  duplicate: {
    input: z.object({ paths: PATHS, copyWord: z.string().min(1) }),
    output: BATCH_OUTCOME,
    describe: '给显示着的这几项各在它自己的目录里拷一份，叫「名字 copyWord」',
    visibility: 'internal',
    risk: 'privileged',
  },
  trash: {
    input: z.object({ paths: PATHS }),
    output: BATCH_OUTCOME,
    describe: '把显示着的这几项移到后台那台电脑的废纸篓',
    visibility: 'internal',
    risk: 'destructive',
  },
  copyPath: {
    input: z.object({ path: PATH }),
    output: COPY_OUTCOME,
    describe: '把一项的路径拷到系统剪贴板；系统不让写（没权限、没焦点、页面不支持）时回 failed',
    visibility: 'internal',
    // 只改系统剪贴板、不改应用里的东西，只读窗口里也能拷
    risk: 'read',
    userGestureOnly: true,
  },
  reveal: {
    input: z.object({ path: PATH }),
    output: BATCH_OUTCOME,
    describe: '让后台在它那台电脑的文件管理器里显示这一项',
    visibility: 'internal',
    risk: 'read',
  },
  confirm: {
    input: NO_INPUT,
    output: z.object({ status: z.enum(['confirmed', 'blocked']) }),
    describe: '按主按钮：交出选中的路径、关掉选择器；主按钮不可点时不做事',
    visibility: 'internal',
    risk: 'safe',
  },
  cancel: command('read', '取消、关掉选择器', NO_INPUT),
} as const;

type FileCommand =
  | 'createItem'
  | 'rename'
  | 'copyItems'
  | 'paste'
  | 'resolveConflict'
  | 'duplicate'
  | 'trash'
  | 'reveal';

/** 动盘上东西的命令（需求 0047）：新建、改名、拷贝剪切粘贴、复制一份、移到废纸篓、在文件管理器里显示。 */
function fileCommands(
  files: FileOperations,
): Pick<CommandImplementations<PickerState, typeof pickerCommands>, FileCommand> {
  return {
    createItem: (input, context) => files.createItem(input, context),
    rename: (input, context) => files.rename(input, context),
    copyItems: (input, context) => files.copyItems(input, context),
    paste: (input, context) => files.paste(input, context),
    resolveConflict: ({ choice }, context) => files.resolveConflict(choice, context),
    duplicate: (input, context) => files.duplicate(input, context),
    trash: ({ paths }, context) => files.trash(paths, context),
    reveal: ({ path }, context) => files.reveal(path, context),
  };
}

/**
 * 写系统剪贴板（需求 0116）。写入在第一个 `await` 之前发起，点击带来的用户激活还在；平台不让写（`RemoteError`）的转成
 * `failed` 交给界面提示，别的错照常抛。
 */
async function copyText(
  clipboard: Clipboard,
  text: string,
): Promise<z.output<typeof COPY_OUTCOME>> {
  try {
    await clipboard.writeText(text);
    return { status: 'copied' };
  } catch (error) {
    if (!(error instanceof RemoteError)) {
      throw error;
    }
    return { status: 'failed' };
  }
}

/**
 * 建选择器的模型（需求 0035）：当前目录、选中项、看法、过滤词，命令见 `pickerCommands`；数据都经 `ctx.fs`，交回结果经
 * `ctx.overlays`，记忆经 `ctx.state`（需求 0116），拷贝路径经 `ctx.clipboard`。`clipboard` 是插件装上时建的那一格，
 * 放选择器自己的剪贴板（拷贝、剪切的文件），这个插件开的每个选择器共用。
 */
export function createPickerModel(clipboard: PickerClipboardSlot) {
  return defineModel({
    type: PICKER_TYPE,
    params: pickOptionsSchema,
    commands: pickerCommands,
    create(ctx: Context, params: PickerParams) {
      const session = new PickerSession({ ctx, params, clipboard });
      return {
        state: session.initialState(),
        commands: {
          enter: ({ path, select }, context) => session.enter(path, context, select),
          goUp: (_input, context) => session.goUp(context),
          goToPlace: ({ kind }, context) => session.goToPlace(kind, context),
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
          setSize: ({ size }, context) => session.setPreference(context, { size }),
          showTag: ({ tag }, context) => session.showTag(tag, context),
          leaveTag: (_input, context) => session.leaveTag(context),
          showIcons: (shown, context) => session.showIcons(shown, context),
          switchHost: ({ hostId }, context) => session.switchHost(hostId, context),
          ...fileCommands(session.files),
          copyPath: ({ path }) => copyText(ctx.clipboard, path),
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

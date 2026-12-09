import { z } from 'zod';
import { defineRpc, defineService, defineTopic } from './contract.ts';

/** `fs.list` 不给 `limit` 时一页几项：第一页小，界面能先画出来。 */
export const FS_PAGE_DEFAULT = 200;

/** `fs.list` 一页最多几项：拉整个目录时后面的页用大页。 */
export const FS_PAGE_MAX = 1000;

/** `fs.suggest` 不给 `limit` 时最多几条。 */
export const FS_SUGGEST_DEFAULT = 20;

/** `fs.suggest` 最多几条，照内部引擎的目录建议。 */
export const FS_SUGGEST_MAX = 100;

/** `fs.icons` 一次最多问几项：一屏看得见的行加上下多画的，够了；再多分几次问。 */
export const FS_ICONS_MAX = 200;

/** `fs.read` 最多读多少字节（5 MiB）：再大的文件只给前面这一段。 */
export const FS_READ_MAX_BYTES = 5_242_880;

/**
 * `fs.createFile` 带的文字最长多少（JavaScript 字符串长度，8 Mi）：按 UTF-8 最多约 24 MiB，跟别的经连接传的大块
 * 一样压在连接的缓冲以下（需求 0160）。
 */
export const FS_CREATE_TEXT_MAX_LENGTH = 8_388_608;

/** `fs.findFiles` 不给 `limit` 时最多几条。 */
export const FS_FIND_DEFAULT = 50;

/** `fs.findFiles` 最多几条：目录树里搜最多显示 500 条。 */
export const FS_FIND_MAX = 500;

/**
 * 目录树和文件清单默认不显示的名字：版本库的数据目录和系统自己的小文件（照 VS Code 的 `files.exclude` 默认值，需求 0076）。
 */
export const FS_HIDDEN_NAMES: readonly string[] = [
  '.git',
  '.svn',
  '.hg',
  'CVS',
  '.DS_Store',
  'Thumbs.db',
];

const pathSchema = z.string().min(1);

/** 图标要多大：`small` 给列表一行（32×32 像素），`large` 给图标视图一格和预览（128×128 像素）。 */
export const fsIconSizeSchema = z.enum(['small', 'large']);

/** 图标要多大，见 {@link fsIconSizeSchema}。 */
export type FsIconSize = z.output<typeof fsIconSizeSchema>;

/** 选的、建议的是目录还是文件。 */
export const fsKindSchema = z.enum(['dir', 'file']);

/** 是目录还是文件，见 {@link fsKindSchema}。 */
export type FsKind = z.output<typeof fsKindSchema>;

/**
 * 目录里的一项。`kind` 为 `package` 的是 macOS 的 `.app` 这类包，当文件显示；符号链接的 `linkTarget` 写它指向什么，
 * 悬空的、成环的照样列出。`size`、`mtime` 只在当前页补，可以没有。没权限的项 `readable` 为假，不让整页失败。
 */
export const fsEntrySchema = z.object({
  /** 原样的名字；比较、排序前由 host 做 NFC 规范化。 */
  name: z.string().min(1),
  path: pathSchema,
  kind: z.enum(['dir', 'file', 'symlink', 'package', 'other']),
  linkTarget: z.object({ kind: z.enum(['dir', 'file', 'missing', 'loop']) }).optional(),
  size: z.number().int().nonnegative().optional(),
  /** 最后修改时间，ISO 8601。 */
  mtime: z.string().optional(),
  /** 按系统判定：类 Unix 是点开头，Windows 是隐藏属性。 */
  hidden: z.boolean(),
  readable: z.boolean(),
});

/** 目录里的一项，见 {@link fsEntrySchema}。 */
export type FsEntry = z.output<typeof fsEntrySchema>;

/** 路径的一段，面包屑用：显示的名字和到这一段为止的完整路径。路径由 host 拆好，界面不自己拆分隔符。 */
export const fsSegmentSchema = z.object({ label: z.string().min(1), path: pathSchema });

/** 路径的一段，见 {@link fsSegmentSchema}。 */
export type FsSegment = z.output<typeof fsSegmentSchema>;

/**
 * 列目录的一页。`segments` 从根（`/`、盘符、卷）到这个目录；`parent` 是上一级，已经是根时为 `null`。
 * `nextCursor` 为 `null` 表示没有下一页；同一个游标翻下去看到的是同一次读取的结果，游标过期了 host 重读目录、
 * 从原来的位置接着往下，不报错。`total` 是目录里一共几项（按这次的过滤），还没读完时为 `null`；
 * `hiddenCount` 是不显示隐藏文件时被藏掉的项数，显示隐藏文件时为 0，还没读完时为 `null`。
 */
export const fsPageSchema = z.object({
  path: pathSchema,
  segments: z.array(fsSegmentSchema).min(1),
  parent: pathSchema.nullable(),
  entries: z.array(fsEntrySchema),
  nextCursor: z.string().min(1).nullable(),
  total: z.number().int().nonnegative().nullable(),
  hiddenCount: z.number().int().nonnegative().nullable(),
});

/** 列目录的一页，见 {@link fsPageSchema}。 */
export type FsPage = z.output<typeof fsPageSchema>;

/**
 * 排序。不管按什么排，文件夹总在前面；名字比较先做 NFC，再按自然顺序（`file2` 在 `file10` 前面，跟访达一样）。
 * 不给时按名字升序。
 */
export const fsSortSchema = z.object({
  by: z.enum(['name', 'mtime', 'size', 'kind']),
  dir: z.enum(['asc', 'desc']),
});

/** 排序，见 {@link fsSortSchema}。 */
export type FsSort = z.output<typeof fsSortSchema>;

/** 过滤：只要目录或文件、按扩展名（不带点，不分大小写）、名字里含某段文字。几项都给时要同时满足。 */
export const fsFilterSchema = z.object({
  kinds: z.array(fsKindSchema).min(1).optional(),
  extensions: z.array(z.string().min(1)).optional(),
  query: z.string().optional(),
});

/** 过滤，见 {@link fsFilterSchema}。 */
export type FsFilter = z.output<typeof fsFilterSchema>;

/**
 * 常用位置：个人收藏（家目录、桌面、文稿、下载，以及常用的开发目录这类普通文件夹 `folder`）和位置（卷、盘、最近）。
 */
export const placeSchema = z.object({
  label: z.string().min(1),
  path: pathSchema,
  kind: z.enum([
    'home',
    'desktop',
    'documents',
    'downloads',
    'applications',
    'folder',
    'volume',
    'drive',
    'cloud',
    'recent',
  ]),
});

/** 常用位置，见 {@link placeSchema}。 */
export type Place = z.output<typeof placeSchema>;

/** 访达侧栏里的一个标签：名字和颜色（系统标签的七种颜色；自定义标签读不到颜色时是 `none`）。 */
export const fsTagSchema = z.object({
  name: z.string().min(1),
  color: z.enum(['none', 'gray', 'green', 'purple', 'blue', 'yellow', 'red', 'orange']),
});

/** 访达侧栏里的一个标签，见 {@link fsTagSchema}。 */
export type FsTag = z.output<typeof fsTagSchema>;

/**
 * 左栏：个人收藏、位置、标签（Mac 上跟访达侧栏一样，读不到时个人收藏是主目录、桌面、文稿、下载和常用的开发目录，
 * 没有标签）；`known` 是主目录、桌面、文稿、下载的路径，快捷键和路径里的 `~` 用它，跟左栏里列不列无关。
 */
export const fsPlacesSchema = z.object({
  favorites: z.array(placeSchema),
  locations: z.array(placeSchema),
  tags: z.array(fsTagSchema),
  known: z.object({
    home: pathSchema,
    desktop: pathSchema.nullable(),
    documents: pathSchema.nullable(),
    downloads: pathSchema.nullable(),
  }),
});

/** 左栏，见 {@link fsPlacesSchema}。 */
export type FsPlaces = z.output<typeof fsPlacesSchema>;

/** 一条建议：完整路径、显示的名字、种类，和 `label` 里命中的字符位置（UTF-16 下标，界面拿来高亮）。 */
export const fsSuggestionSchema = z.object({
  path: pathSchema,
  label: z.string().min(1),
  kind: fsKindSchema,
  hits: z.array(z.number().int().nonnegative()),
});

/** 一条建议，见 {@link fsSuggestionSchema}。 */
export type FsSuggestion = z.output<typeof fsSuggestionSchema>;

/** `fs.stat` 的出参：这一项，是符号链接且目标在时再带目标。 */
export const fsStatSchema = fsEntrySchema.extend({ target: fsEntrySchema.optional() });

/** `fs.stat` 的出参，见 {@link fsStatSchema}。 */
export type FsStat = z.output<typeof fsStatSchema>;

const sizeSchema = z.number().int().nonnegative();

/**
 * `fs.read` 的出参（需求 0072）：是文本给文字（UTF-8，开头的 BOM 不算），不是文本只给大小和修改时间。文件比
 * {@link FS_READ_MAX_BYTES} 大时 `text` 只是前面一段、`isTruncated` 为真。`size` 是整个文件的大小，`mtime` 是 ISO 8601。
 */
export const fsFileContentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    text: z.string(),
    isTruncated: z.boolean(),
    size: sizeSchema,
    mtime: z.string(),
  }),
  z.object({ kind: z.literal('binary'), size: sizeSchema, mtime: z.string() }),
]);

/** `fs.read` 的出参，见 {@link fsFileContentSchema}。 */
export type FsFileContent = z.output<typeof fsFileContentSchema>;

/**
 * `fs.findFiles` 找到的一项（需求 0076）：路径、是文件还是文件夹、从找的那个文件夹下面一层到它自己的各级（host 拆好），
 * 和名字里命中的字的位置（只在路径里对上时为空）。
 */
export const fsFoundItemSchema = z.object({
  path: pathSchema,
  kind: fsKindSchema,
  segments: z.array(fsSegmentSchema).min(1),
  hits: z.array(z.number().int().nonnegative()),
});

/** `fs.findFiles` 找到的一项，见 {@link fsFoundItemSchema}。 */
export type FsFoundItem = z.output<typeof fsFoundItemSchema>;

/**
 * `fs.watchDir` 的推送：这个目录的直接子项新增或变了（`upsert`）、不在了（`remove`），或者变化太多、目录本身被删或改名了
 * （`reset`，客户端重新 `list`）。客户端先订再 `list`，中间的变化不会漏。
 */
export const fsWatchEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), entry: fsEntrySchema }),
  z.object({ kind: z.literal('remove'), path: pathSchema }),
  z.object({ kind: z.literal('reset') }),
]);

/**
 * `fs.move`、`fs.copy` 的目标已经有同名的一项时怎么办：`fail` 回 `CONFLICT`、两边都不动；`keepBoth` 换一个没人用的名字
 * （`名字 2`、`名字 3`……，文件加在扩展名前面）；`replace` 先把原来那一项移到废纸篓再放过去（需求 0071）。
 */
export const fsConflictPolicySchema = z.enum(['fail', 'keepBoth', 'replace']);

/** 重名时怎么办，见 {@link fsConflictPolicySchema}。 */
export type FsConflictPolicy = z.output<typeof fsConflictPolicySchema>;

const nameSchema = z.string().min(1);
// 把一项放到 `parent` 下、叫 `name`：挪和拷的入参一样
const placementSchema = z.object({
  source: pathSchema,
  parent: pathSchema,
  name: nameSchema,
  onConflict: fsConflictPolicySchema.optional(),
});
const onePathSchema = z.object({ path: pathSchema });
const nothingSchema = z.object({});

/** `fs.watchDir` 的推送，见 {@link fsWatchEventSchema}。 */
export type FsWatchEvent = z.output<typeof fsWatchEventSchema>;

/**
 * 文件服务：读 host 所在那台电脑上的文件系统，给文件选择器和以后的文件树用。路径的拆分、上一级、盘符和卷都由 host 算好，
 * 界面从不自己解析分隔符。引擎的数据目录不出现在任何结果里。读都能用 `cancel` 帧取消。
 *
 * 错误：路径不存在或者不是目录回 `NOT_FOUND`；目录本身没权限读回 `PERMISSION_DENIED`；读受系统隐私保护的目录挂住时
 * 5 秒回 `TIMEOUT`；`mkdir`、`createFile` 同名已存在回 `CONFLICT`，名字是空、`.`、`..` 或者带路径分隔符回 `INVALID_INPUT`。
 *
 * 改盘上东西的方法（需求 0046）一次只动一项。删东西只有 `trash`：软件里不做找不回来的删除（需求 0071）。
 * `move`、`copy` 的目标重名时照 `onConflict`（不给就是 `fail`，回 `CONFLICT`；`replace` 把原来那一项移到废纸篓）；
 * 把文件夹挪进、拷进它自己里面回 `INVALID_INPUT`。`trash`、`move` 不动盘的根目录、用户的主目录和 host 自己的
 * 数据目录，回 `INVALID_INPUT`。`reveal` 在 host 那台电脑的文件管理器里显示一项，界面只在 host 就是本机时用它。
 * 这台电脑的系统还不会移到废纸篓、不会在文件管理器里显示时，`trash`、`reveal`（和要替换的 `move`、`copy`）回 `UNAVAILABLE`。
 *
 * `icons`（需求 0070）按路径给系统里的图标：问的是一批，其中一项不在了只是那一项为 `null`，不让整批失败；
 * 路径不是绝对路径回 `INVALID_INPUT`，这台电脑的系统还给不了图标时回 `UNAVAILABLE`。
 *
 * `read`（需求 0072）读一个文件：符号链接读它指向的；不存在、是目录、不是普通文件（比如管道）回 `NOT_FOUND`，
 * 没权限回 `PERMISSION_DENIED`，5 秒读不出来回 `TIMEOUT`。是不是文本照内部引擎的判法：有 0 字节、UTF-8 解不开、
 * 控制字符超过三成的算二进制。
 *
 * `findFiles`（需求 0076）在一个文件夹里按名字找：host 第一次在这个文件夹里找时把它列一遍、建成常驻的文件清单
 * （照文件夹里的 `.gitignore`，不进 {@link FS_HIDDEN_NAMES}，不跟着链接进目录，最多 30 万项），建好之前的查询等它建好；
 * 之后靠监听跟着盘上变，10 分钟没人找就放掉。匹配照 IDEA 的驼峰规则，`isContiguous` 时要连续对上；空格分开的几段都要对上，
 * 含 `/` 的一段对路径。文件夹不存在、不是目录回 `NOT_FOUND`。
 */
export const fsContract = defineService('fs', {
  methods: {
    list: defineRpc({
      input: z.object({
        path: pathSchema,
        cursor: z.string().min(1).optional(),
        limit: z.number().int().min(1).max(FS_PAGE_MAX).optional(),
        sort: fsSortSchema.optional(),
        showHidden: z.boolean().optional(),
        filter: fsFilterSchema.optional(),
      }),
      output: fsPageSchema,
      risk: 'read',
      describe: '列一个目录，分页；不给 limit 时一页 200 项，最多 1000',
    }),
    stat: defineRpc({
      input: z.object({ path: pathSchema }),
      output: fsStatSchema,
      risk: 'read',
      describe: '看一项：种类、大小、修改时间；符号链接再带目标',
    }),
    places: defineRpc({
      input: z.object({}),
      output: fsPlacesSchema,
      risk: 'read',
      describe:
        '左栏：个人收藏、位置、标签（Mac 上跟访达侧栏一样），和主目录、桌面、文稿、下载的路径',
    }),
    tagged: defineRpc({
      input: z.object({ tag: z.string().min(1) }),
      output: z.object({ entries: z.array(fsEntrySchema), isTruncated: z.boolean() }),
      risk: 'read',
      describe:
        '带这个访达标签的文件和文件夹（Mac 上靠 Spotlight 找），文件夹在前、按名字排，最多 500 项；别的系统回 UNAVAILABLE',
    }),
    icons: defineRpc({
      input: z.object({
        paths: z.array(pathSchema).min(1).max(FS_ICONS_MAX),
        size: fsIconSizeSchema,
      }),
      output: z.object({
        /** 去重后的图：PNG 的 base64。 */
        images: z.array(z.string().min(1)),
        /** 跟 `paths` 一一对应：用 `images` 里的第几张；这一项不在了、给不出图时是 `null`。 */
        icons: z.array(z.number().int().nonnegative().nullable()),
      }),
      risk: 'read',
      describe:
        '这些项在系统文件管理器里的图标（Mac 上跟访达一样），一批最多 200 项，同样的图只给一份；别的系统回 UNAVAILABLE',
    }),
    read: defineRpc({
      input: onePathSchema,
      output: fsFileContentSchema,
      risk: 'read',
      describe:
        '读一个文件：是文本就给文字，最多 5 MiB，再大只给前面一段；不是文本只给大小和修改时间',
    }),
    findFiles: defineRpc({
      input: z.object({
        root: pathSchema,
        query: z.string().min(1),
        kinds: z.array(fsKindSchema).min(1).optional(),
        isContiguous: z.boolean().optional(),
        limit: z.number().int().min(1).max(FS_FIND_MAX).optional(),
      }),
      output: z.object({ items: z.array(fsFoundItemSchema), isTruncated: z.boolean() }),
      risk: 'read',
      describe:
        '在一个文件夹里按名字找文件和文件夹：照 .gitignore，驼峰模糊匹配，好的在前；默认最多 50 条，最多 500',
    }),
    suggest: defineRpc({
      input: z.object({
        input: z.string(),
        kinds: z.array(fsKindSchema).min(1).optional(),
        limit: z.number().int().min(1).max(FS_SUGGEST_MAX).optional(),
      }),
      output: z.object({ items: z.array(fsSuggestionSchema) }),
      risk: 'read',
      describe:
        '边打边出建议：像路径的（以 / ~ 或盘符开头）在上一级里按最后一段补全，别的按名字模糊匹配；默认只要目录、最多 20 条',
    }),
    mkdir: defineRpc({
      input: z.object({ parent: pathSchema, name: nameSchema }),
      output: fsEntrySchema,
      risk: 'privileged',
      describe: '在一个目录下建文件夹',
    }),
    createFile: defineRpc({
      input: z.object({
        parent: pathSchema,
        name: nameSchema,
        /** 文件的内容，按 UTF-8 写；不给是空文件（需求 0160）。 */
        text: z.string().max(FS_CREATE_TEXT_MAX_LENGTH).optional(),
        /** 重名时：`fail`（不给就是它）回 CONFLICT，`keepBoth` 换成「名字 2.扩展名」这样没人用的名字。没有替换：只建新的。 */
        onConflict: fsConflictPolicySchema.exclude(['replace']).optional(),
      }),
      output: fsEntrySchema,
      risk: 'privileged',
      describe:
        '在一个目录下建一个文件，给了 text 就写进去，不给是空的；重名时照 onConflict 回 CONFLICT 或换个名字，原来的不动（只建新的，不改已有的文件）；回建好的那一项',
    }),
    move: defineRpc({
      input: placementSchema,
      output: fsEntrySchema,
      risk: 'privileged',
      describe: '把一项挪成 parent 下叫 name 的一项；parent 就是它原来的目录时是改名',
    }),
    copy: defineRpc({
      input: placementSchema,
      output: fsEntrySchema,
      risk: 'privileged',
      describe: '把一项拷成 parent 下叫 name 的一项，文件夹连里面的一起；原来的不动',
    }),
    trash: defineRpc({
      input: onePathSchema,
      output: nothingSchema,
      risk: 'destructive',
      describe: '移到这台电脑的废纸篓',
    }),
    reveal: defineRpc({
      input: onePathSchema,
      output: nothingSchema,
      risk: 'safe',
      describe: '在这台电脑的文件管理器里显示这一项（Mac 上是访达：打开它所在的目录并选中它）',
    }),
  },
  topics: {
    watchDir: defineTopic({
      args: z.object({ path: pathSchema }),
      snapshot: z.object({}),
      event: fsWatchEventSchema,
      sequence: 'host',
      describe: '一个目录的直接子项有增删改时推送',
    }),
  },
});

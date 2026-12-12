import { z } from 'zod';

/**
 * 发布用的总清单和软件条目（需求 0225 定格式，0184 的流水线写、host 读，只此一份）。每次发布由流水线从已发布的 release
 * 整份重算、用 Ed25519 签名，放在 GitHub 上最新的 `index-<n>` release 里。软件和插件都从这一份查更新；读的一方只认
 * 自己这一版的格式，对不上整份不用。
 */
export const RELEASE_INDEX_FORMAT = 1;
/** 发布在哪个 GitHub 仓库：软件只认这里的清单，流水线和生成钥匙的命令只往这里写。 */
export const RELEASE_REPOSITORY = 'WolffyCode/OpenAtelier';
/** 去哪下：GitHub 的网页下载（`<这里>/<仓库>/releases/...`），不调 api.github.com。测试包可以换成本机的假服务。 */
export const RELEASE_SITE_URL = 'https://github.com';
/**
 * release 页面：手动下载、重装都去这里（位置不对时的「去 GitHub 下载」、没有「上一个」时的链接，0227）。
 * 永远是真 GitHub 上的这一页，测试换掉的只是检查器去哪查，不是给人看的这个链接。
 */
export const RELEASES_PAGE_URL = `${RELEASE_SITE_URL}/${RELEASE_REPOSITORY}/releases`;
/** `index.json.sig`（以后插件包的 `plugin.sig` 也是）的格式号。 */
export const INDEX_SIGNATURE_FORMAT = 1;

/** 改到软件的一次合并：合进去以后的版本号、合并标题、它在 alpha 第一父链上的提交号前 8 位。 */
export const appChangeSchema = z.object({
  version: z.string(),
  title: z.string(),
  commit: z.string(),
});

/**
 * 附件的文件名：只许字母、数字和 `.`、`_`、`+`、`-`，不许 `/`、`..` 打头。读的一方要把它拼进本机路径（下载到哪），
 * 清单签过名也先核一遍。流水线打的是 `OpenAtelier-<完整版本号>-<平台>.zip`。
 */
const RELEASE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

/** release 里的一个附件：文件名、字节数、sha256（小写十六进制）。 */
export const releaseFileSchema = z.object({
  name: z.string().regex(RELEASE_FILE_NAME, '附件文件名只许字母、数字和 . _ + -，不许带目录'),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/**
 * 插件接口级别的范围：现在是第几级、还认的最老一级。总清单、`welcome`、插件列表都用这一份（需求 0238）。
 */
export const pluginApiRangeSchema = z.object({
  level: z.number().int(),
  minLevel: z.number().int(),
});

/** 插件接口级别的范围，见 {@link pluginApiRangeSchema}。 */
export type PluginApiRange = z.output<typeof pluginApiRangeSchema>;

/** 软件的一版：总清单里 `app.<通道>` 是它，每个软件 release 里的 `app-entry.json` 也是它。 */
export const appEntrySchema = z.object({
  version: z.string(),
  commit: z.string(),
  tag: z.string(),
  publishedAt: z.string(),
  /** 最低的 macOS 版本，比如 `13.0`。 */
  minimumOS: z.string(),
  /** 对客户端内核（页面）的插件接口级别。 */
  pluginApi: pluginApiRangeSchema,
  /** 对主机内核的插件接口级别；1.0.0 以前发的版本没有。 */
  hostPluginApi: pluginApiRangeSchema.optional(),
  dataFormats: z.object({ canvas: z.number().int() }),
  /** 按平台分，`darwin-arm64` 这样；纯 JS 的东西用 `any`。 */
  files: z.record(z.string(), releaseFileSchema),
  /** 从上一个发布的同通道版本到这一版之间的合并，最新的在前，最多 50 条。 */
  changes: z.array(appChangeSchema),
});

const withdrawalSchema = z.object({ version: z.string(), reason: z.string(), at: z.string() });

/** 总清单 `index.json`：两个通道各一版软件、插件条目、撤回记录。 */
export const releaseIndexSchema = z.object({
  format: z.literal(RELEASE_INDEX_FORMAT),
  /** 第几份，只增不减：读的一方记见过的最大值，更小的不用。 */
  sequence: z.number().int().positive(),
  generatedAt: z.string(),
  /** `owner/name`。 */
  repository: z.string(),
  /** 每个通道一版；一版都没有（比如全撤回了）是 null。 */
  app: z.object({ beta: appEntrySchema.nullable(), release: appEntrySchema.nullable() }),
  /** 插件条目的字段归插件机制，这里不拆；第一次 beta 是 `{}`。 */
  plugins: z.record(z.string(), z.unknown()),
  withdrawn: z.object({
    app: z.array(withdrawalSchema),
    plugins: z.record(z.string(), z.array(withdrawalSchema)),
  }),
});

/** 签名文件：签的是被签文件的原始字节。清单钥匙只有一把（需求 0232），不带钥匙编号。 */
export const indexSignatureSchema = z.object({
  format: z.literal(INDEX_SIGNATURE_FORMAT),
  /** Ed25519 签名的 base64。 */
  signature: z.string(),
});

/** 改到软件的一次合并，见 {@link appChangeSchema}。 */
export type AppChange = z.output<typeof appChangeSchema>;
/** release 里的一个附件，见 {@link releaseFileSchema}。 */
export type ReleaseFile = z.output<typeof releaseFileSchema>;
/** 软件的一版，见 {@link appEntrySchema}。 */
export type AppEntry = z.output<typeof appEntrySchema>;
/** 总清单，见 {@link releaseIndexSchema}。 */
export type ReleaseIndex = z.output<typeof releaseIndexSchema>;
/** 签名文件，见 {@link indexSignatureSchema}。 */
export type IndexSignature = z.output<typeof indexSignatureSchema>;

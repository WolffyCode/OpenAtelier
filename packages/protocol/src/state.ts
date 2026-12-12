import { z } from 'zod';
import { defineRpc, defineService, defineTopic } from './contract.ts';
import { jsonValueSchema, type JsonValue } from './json.ts';
import { pluginIdSchema } from './ids.ts';

// 状态名就是 host 上的文件名：别让它跑出插件自己的目录
const STATE_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * 一份状态的值最大多大：值的 JSON 文本按 UTF-8 算的字节数（1 MiB）。状态是软件自己记的小东西（最近打开、上次的位置），
 * 不是放文件内容的地方；写的时候查，超了回 `INVALID_INPUT`。
 */
export const STATE_VALUE_MAX_BYTES = 1_048_576;

// 码点过了这几道线，UTF-8 各多用一个字节；不到第一道线的是 ASCII，一个字节
const TWO_BYTE_FROM = 0x80;
const THREE_BYTE_FROM = 0x800;
const FOUR_BYTE_FROM = 0x1_0000;
const MULTIBYTE_LIMITS: readonly number[] = [TWO_BYTE_FROM, THREE_BYTE_FROM, FOUR_BYTE_FROM];
const BYTES_PER_CODE_POINT = 1;

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    const extraBytes = MULTIBYTE_LIMITS.filter((limit) => codePoint >= limit).length;
    bytes += BYTES_PER_CODE_POINT + extraBytes;
  }
  return bytes;
}

/** 一个值的 JSON 文本按 UTF-8 算有多少字节；{@link STATE_VALUE_MAX_BYTES} 按它量。只量值本身，不包文件外面那一层。 */
export function stateValueBytes(value: JsonValue): number {
  return utf8ByteLength(JSON.stringify(value));
}

/**
 * 状态名最长多少个字符。状态名就是 host 上的文件名，写盘时还先写一个临时文件（名字后面再接一串随机数和 `.tmp`，
 * 比正式文件名长 46 个字符）；主流文件系统一个名字最多 255 字节，留出这些余量。
 */
export const STATE_NAME_MAX_LENGTH = 200;

/**
 * 是不是状态名的写法：插件里唯一的短横线名字，小写字母开头，比如 `recent-folders`；长度不超过
 * {@link STATE_NAME_MAX_LENGTH}。
 */
export function isStateName(name: string): boolean {
  return name.length <= STATE_NAME_MAX_LENGTH && STATE_NAME_PATTERN.test(name);
}

/** 状态名的 schema，见 {@link isStateName}。 */
export const stateNameSchema = z
  .string()
  .refine(
    isStateName,
    `要写成小写字母、数字和短横线，字母开头，不超过 ${STATE_NAME_MAX_LENGTH} 个字符`,
  );

/** 一份状态现在的样子：值和它的 revision（每成功写一次加一）。没存过时值是默认值、revision 是 0。 */
export const stateSnapshotSchema = z.object({
  value: jsonValueSchema,
  revision: z.number().int().nonnegative(),
});

/** 一份状态现在的样子，见 {@link stateSnapshotSchema}。 */
export type StateSnapshot = z.output<typeof stateSnapshotSchema>;

const revisionSchema = z.number().int().nonnegative();
const stateRefSchema = z.object({ plugin: pluginIdSchema, name: stateNameSchema });

/**
 * 插件状态 `ctx.state` 在协议上的样子（需求 0110）。核心服务，只有 host 自己能提供。`plugin` 由客户端的框架按调用方
 * 认出来填上，host 查这个插件装着、该跑、声明过这个名字，查不到回 `NOT_FOUND`；默认值不经协议，各端按自己的声明补。
 */
export const stateContract = defineService('openatelier.shell/state', {
  version: '1.0',
  title: { 'zh-CN': '插件状态', en: 'Plugin state' },
  allow: ['system', 'official', 'personal'],
  methods: {
    get: defineRpc({
      input: stateRefSchema,
      output: stateSnapshotSchema,
      risk: 'read',
      describe:
        '读插件的一份状态：值和它的 revision。没存过时值是默认值、revision 是 0；这个插件没装、不该跑或者没声明这个名字回 NOT_FOUND',
    }),
    update: defineRpc({
      input: stateRefSchema
        .extend({ value: jsonValueSchema, expectedRevision: revisionSchema })
        .refine(({ value }) => stateValueBytes(value) <= STATE_VALUE_MAX_BYTES, {
          message: `值的 JSON 文本超过了 ${STATE_VALUE_MAX_BYTES} 个字节`,
          path: ['value'],
        }),
      output: z.object({ revision: revisionSchema }),
      risk: 'safe',
      describe:
        '整份换掉插件的一份状态，回新的 revision。expectedRevision 跟现在的不一样回 CONFLICT（别的窗口刚改过），值不合这个插件的声明或者太大回 INVALID_INPUT；没声明的名字回 NOT_FOUND',
    }),
  },
  topics: {
    changes: defineTopic({
      args: stateRefSchema,
      snapshot: stateSnapshotSchema,
      event: stateSnapshotSchema,
      sequence: 'host',
      describe: '一份状态现在的样子：开场是整份，之后每次被改了（别的窗口、后台半）推一份新的整份',
    }),
  },
});

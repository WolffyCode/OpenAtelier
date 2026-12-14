import { z } from 'zod';
import { protocolErrorSchema } from './errors.ts';
import { displayTextSchema } from './display-text.ts';
import { clientIdSchema, hostIdSchema } from './ids.ts';
import { registryEntrySchema, uiGroupSchema } from './plugins.ts';
import { pluginApiRangeSchema } from './release-index.ts';

/** 协议号的范围：`hello` 带客户端认的范围，`hello.rejected` 带 host 认的范围（需求 0238）。 */
export const protocolRangeSchema = z
  .object({ min: z.number().int().positive(), max: z.number().int().positive() })
  .refine((range) => range.min <= range.max, '范围的 min 不能大于 max');

/** 协议号的范围，见 {@link protocolRangeSchema}。 */
export type ProtocolRange = z.output<typeof protocolRangeSchema>;

/**
 * 这一版认的协议号范围。协议号管帧的形状和内核服务的契约；从 2 起帧只加不改（只加可选字段，不认识的键忽略），
 * 真正放开范围（`min` 低于 `max`）等多主机那一版（需求 0245）。
 */
export const PROTOCOL_RANGE: ProtocolRange = { min: 2, max: 2 };

/**
 * 握手选协议号（需求 0245）：`client` 是 `hello.protocol` 的原样，不是范围的形状（比如协议 1 的客户端发来的数字）、
 * 跟 host 的范围不交，都拒并带上 host 的范围；否则取交集里最高的那个。
 */
export function negotiateProtocol(
  client: unknown,
  host: ProtocolRange,
): { protocol: number } | { rejected: ProtocolRange } {
  const parsed = protocolRangeSchema.safeParse(client);
  if (!parsed.success) {
    return { rejected: host };
  }
  const highest = Math.min(parsed.data.max, host.max);
  const lowest = Math.max(parsed.data.min, host.min);
  if (highest < lowest) {
    return { rejected: host };
  }
  return { protocol: highest };
}

/** 订阅的游标：`epoch` 是这串推送的身份，`seq` 是客户端手里最后一条的序号。 */
export const cursorSchema = z.object({
  epoch: z.string().min(1),
  seq: z.number().int().nonnegative(),
});

/** 订阅的游标，见 {@link cursorSchema}。 */
export type Cursor = z.output<typeof cursorSchema>;

/**
 * 一个服务现在的状态（需求 0238 冻结、0245 落）：`online` 才能用；`offline`、`unavailable` 带给人看的原因，
 * `missing`（没人提供）、`incompatible`（版本对不上）由门面给出。服务常驻，不会因为不能用就消失。
 */
export const serviceStatusSchema = z.union([
  z.object({
    state: z.enum(['starting', 'online', 'updating']),
    version: z.string().optional(),
  }),
  z.object({ state: z.enum(['offline', 'missing']), reason: displayTextSchema }),
  z.object({ state: z.literal('incompatible'), wanted: z.string(), provided: z.string() }),
  z.object({ state: z.literal('unavailable'), reason: displayTextSchema }),
]);

/** 一个服务的状态，见 {@link serviceStatusSchema}。 */
export type ServiceStatus = z.output<typeof serviceStatusSchema>;

/** 服务能不能用只看这一处：没报状态（还没连上、host 不认识这个服务）算不能用。 */
export function isServiceOnline(status: ServiceStatus | undefined): boolean {
  return status?.state === 'online';
}

/** 各服务的可用状态，键是服务名。 */
export const serviceStatusesSchema = z.record(z.string(), serviceStatusSchema);

const requestIdSchema = z.string().min(1);

const helloFrameSchema = z.object({
  t: z.literal('hello'),
  protocol: protocolRangeSchema,
  /** 客户端有的能力，名字只从 `PROTOCOL_FEATURES` 里取。 */
  features: z.array(z.string()),
  credential: z.string().min(1),
  clientId: clientIdSchema,
  /**
   * 这个窗口是谁（需求 0265）：页面放在 sessionStorage 里，整页重载还是它，新开的窗口换一个。host 按它记这个窗口的界面插件
   * 版本组；不是窗口的客户端不带。
   */
  windowId: z.string().min(1).optional(),
  client: z.object({
    kind: z.enum(['window', 'page', 'shell']),
    version: z.string(),
  }),
});

const reqFrameSchema = z.object({
  t: z.literal('req'),
  id: requestIdSchema,
  method: z.string().min(1),
  input: z.unknown().optional(),
});

const subFrameSchema = z.object({
  t: z.literal('sub'),
  id: requestIdSchema,
  topic: z.string().min(1),
  args: z.unknown().optional(),
  cursor: cursorSchema.optional(),
});

const cancelFrameSchema = z.object({ t: z.literal('cancel'), id: requestIdSchema });

const unsubFrameSchema = z.object({ t: z.literal('unsub'), id: requestIdSchema });

const pingFrameSchema = z.object({ t: z.literal('ping'), at: z.number() });

/**
 * 客户端发给 host 的帧。连上后第一帧必须是 `hello`；`req` 的 `id`、`sub` 的 `id` 由客户端生成，在这条连接里唯一。
 * `input`、`args` 在这里不解释，host 按方法、话题的声明再校验。`unsub` 不回帧。
 * `cancel` 取消一个还没回复的 `req`：每个 `req` 照样只回一个 `res`，实现照着停下的回 `CANCELED`，已经做完或者停不下的
 * 照常回结果；`id` 不认识（已经回过、或者从没发过）的不理，也不回帧。
 */
export const clientFrameSchema = z.discriminatedUnion('t', [
  helloFrameSchema,
  reqFrameSchema,
  cancelFrameSchema,
  subFrameSchema,
  unsubFrameSchema,
  pingFrameSchema,
]);

/** 客户端发给 host 的帧，见 {@link clientFrameSchema}。 */
export type ClientFrame = z.output<typeof clientFrameSchema>;

/** 方法调用的结果：成功带出参，失败带错误。 */
export const resultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), output: z.unknown() }),
  z.object({ ok: z.literal(false), error: protocolErrorSchema }),
]);

/** 方法调用的结果，见 {@link resultSchema}。 */
export type Result = z.output<typeof resultSchema>;

// 字段一律必填（需求 0245）
const welcomeFrameSchema = z.object({
  t: z.literal('welcome'),
  /** 两边范围交集里最高的那个。 */
  protocol: z.number().int().positive(),
  /** 这台 host 有的能力，名字只从 `PROTOCOL_FEATURES` 里取；查只用 `hasFeature`。 */
  features: z.array(z.string()),
  hostId: hostIdSchema,
  hostEpoch: z.string().min(1),
  /** 软件的完整版本号，比如 `0.4.0-beta`、`0.0.0-alpha+1a2b3c4d`。 */
  hostVersion: z.string(),
  /** 这台 host 的数据目录（需求 0288）：给人看的，设置的「主机 › 概览」显示它。 */
  dataDirectory: z.string(),
  /** 这台电脑叫什么（需求 0300）：Mac 上是用户给电脑起的名字；设置左栏、目录条写它。只给界面显示。 */
  hostName: z.string(),
  role: z.enum(['window', 'shell']),
  services: serviceStatusesSchema,
  plugins: z.array(registryEntrySchema),
  /** 两侧的插件接口级别：主机内核、客户端内核各一个。 */
  pluginApi: z.object({ host: pluginApiRangeSchema, page: pluginApiRangeSchema }),
  safeMode: z.boolean(),
  /** 这个窗口的界面系统插件版本组（需求 0265）：只发给带 `windowId` 的连接；没有插件担角色时 `plugins` 是空的。 */
  uiGroup: uiGroupSchema.optional(),
});

/** `welcome` 帧，见 {@link hostFrameSchema}。 */
export type Welcome = z.output<typeof welcomeFrameSchema>;

const helloRejectedFrameSchema = z.object({
  t: z.literal('hello.rejected'),
  reason: z.enum(['bad-credential', 'protocol-mismatch']),
  /** host 自己认的协议范围和软件版本：客户端据此说清要更新的是哪一边。 */
  host: z.object({ protocol: protocolRangeSchema, version: z.string() }),
});

const resFrameSchema = z.object({ t: z.literal('res'), id: requestIdSchema, result: resultSchema });

const subOpenFrameSchema = z.object({
  t: z.literal('sub.open'),
  id: requestIdSchema,
  epoch: z.string().min(1),
  seq: z.number().int().nonnegative(),
  mode: z.enum(['snapshot', 'changes']),
  reason: z.enum(['no-cursor', 'epoch-changed', 'cursor-expired']).optional(),
  data: z.unknown(),
});

const subEventFrameSchema = z.object({
  t: z.literal('sub.event'),
  id: requestIdSchema,
  epoch: z.string().min(1),
  prevSeq: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  data: z.unknown(),
});

const subResetFrameSchema = z.object({
  t: z.literal('sub.reset'),
  id: requestIdSchema,
  reason: z.literal('epoch-changed'),
});

const subClosedFrameSchema = z.object({
  t: z.literal('sub.closed'),
  id: requestIdSchema,
  error: protocolErrorSchema.optional(),
});

const pongFrameSchema = z.object({ t: z.literal('pong'), at: z.number() });

/**
 * host 发给客户端的帧。`sub.open` 是开场：`mode` 为 `snapshot` 时 `data` 是整份（不是因为客户端没带游标时写明原因），
 * 为 `changes` 时只含游标之后缺的那段；`sub.event` 的 `prevSeq` 对不上客户端手里的 `seq`，客户端带自己的游标重订；
 * `prevSeq` 等于 `seq` 的 `sub.event` 是原地刷新（已有的数据补了内容，不占新位置），客户端照收、游标不动；
 * 收到 `sub.reset` 也一样。`sub.reset`、`sub.closed` 之后这条订阅就没了，它的 `id` 可以再用。
 */
export const hostFrameSchema = z.discriminatedUnion('t', [
  welcomeFrameSchema,
  helloRejectedFrameSchema,
  resFrameSchema,
  subOpenFrameSchema,
  subEventFrameSchema,
  subResetFrameSchema,
  subClosedFrameSchema,
  pongFrameSchema,
]);

/** host 发给客户端的帧，见 {@link hostFrameSchema}。 */
export type HostFrame = z.output<typeof hostFrameSchema>;

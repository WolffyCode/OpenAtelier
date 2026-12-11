import { z } from 'zod';
import { protocolErrorSchema } from './errors.ts';
import { clientIdSchema, hostIdSchema } from './ids.ts';
import { pluginApiSchema, registryEntrySchema } from './plugins.ts';

/**
 * 协议的主版本。两端不一致时 host 回 `hello.rejected`，客户端提示升级；只有不兼容的改动才加一，
 * 加帧、加字段、加服务都不加。
 */
export const PROTOCOL_VERSION = 1;

/** 协议号的范围：`hello` 带客户端认的范围，`hello.rejected` 带 host 认的范围（需求 0238，协议 2 起用）。 */
export const protocolRangeSchema = z
  .object({ min: z.number().int().positive(), max: z.number().int().positive() })
  .refine((range) => range.min <= range.max, '范围的 min 不能大于 max');

/** 协议号的范围，见 {@link protocolRangeSchema}。 */
export type ProtocolRange = z.output<typeof protocolRangeSchema>;

/**
 * 这一版认的协议号范围。协议 2 起帧只加不改；真正放开范围（`min` 低于 `max`）等多主机那一版。K15 换上协议 2 的帧时
 * 删掉上面的 {@link PROTOCOL_VERSION}。
 */
export const PROTOCOL_RANGE: ProtocolRange = { min: 2, max: 2 };

/** 订阅的游标：`epoch` 是这串推送的身份，`seq` 是客户端手里最后一条的序号。 */
export const cursorSchema = z.object({
  epoch: z.string().min(1),
  seq: z.number().int().nonnegative(),
});

/** 订阅的游标，见 {@link cursorSchema}。 */
export type Cursor = z.output<typeof cursorSchema>;

/** 一个服务现在可不可用：不可用时写明原因（启动中、崩了、被关掉）。服务常驻，不会因为不可用就消失。 */
export const serviceStatusSchema = z.object({
  available: z.boolean(),
  reason: z.enum(['starting', 'crashed', 'disabled']).optional(),
});

/** 一个服务的可用状态，见 {@link serviceStatusSchema}。 */
export type ServiceStatus = z.output<typeof serviceStatusSchema>;

/** 各服务的可用状态，键是服务名。 */
export const serviceStatusesSchema = z.record(z.string(), serviceStatusSchema);

const requestIdSchema = z.string().min(1);

const helloFrameSchema = z.object({
  t: z.literal('hello'),
  protocol: z.number().int().positive(),
  credential: z.string().min(1),
  clientId: clientIdSchema,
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

// 后面三个是需求 0107 追加的：老 host 不发，所以是可选的；客户端没收到就当这台 host 不报插件
const welcomeFrameSchema = z.object({
  t: z.literal('welcome'),
  protocol: z.number().int().positive(),
  hostId: hostIdSchema,
  hostEpoch: z.string().min(1),
  /** 软件的完整版本号，比如 `0.4.0-beta`、`0.0.0-alpha+1a2b3c4d`。 */
  hostVersion: z.string(),
  role: z.enum(['window', 'shell']),
  services: serviceStatusesSchema,
  plugins: z.array(registryEntrySchema).optional(),
  pluginApi: pluginApiSchema.optional(),
  safeMode: z.boolean().optional(),
});

const helloRejectedFrameSchema = z.object({
  t: z.literal('hello.rejected'),
  reason: z.enum(['bad-credential', 'protocol-mismatch']),
  hostProtocol: z.number().int().positive(),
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

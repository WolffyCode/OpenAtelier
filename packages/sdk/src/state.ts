import {
  isStateName,
  jsonValueSchema,
  RemoteError,
  STATE_NAME_MAX_LENGTH,
  STATE_VALUE_MAX_BYTES,
  stateSnapshotSchema,
  stateValueBytes,
  type JsonValue,
} from '@openatelier/protocol';
import type { Context } from 'cordis';
import { prettifyError, z } from 'zod';

/** 写一份声明时给的：名字、版本、值的规则。用 {@link defineState} 变成声明。 */
export interface StateSpec<Schema extends z.ZodType = z.ZodType> {
  /** 插件里唯一的名字，也是 host 上的文件名：小写字母开头，只有小写字母、数字和短横线，比如 `recent-folders`。 */
  readonly name: string;
  /** 声明的版本：值的规则变了就加一。存下来的版本跟它不一样的当读不懂，用默认值，不做迁移。 */
  readonly version: number;
  /**
   * 值的规则。顶层要有默认值（`.default(…)`）：没存过、读不懂时 `get` 给的就是它按规则过一遍之后的样子。
   */
  readonly schema: Schema;
}

/**
 * 按声明把存着的 JSON 读成值：读得懂的给解析过、冻结的值，读不懂的给错在哪。
 */
export type StateValueReader<Schema extends z.ZodType = z.ZodType> = (
  stored: unknown,
) => { readonly value: z.output<Schema> } | { readonly error: z.ZodError };

// 默认值、读取器在定义时建好，跟声明放在一起：不导出，只能经 defineState 放进去
const DEFAULT_VALUE = Symbol('state default');
const READ_VALUE = Symbol('state read value');

/**
 * 一份状态的声明，{@link defineState} 给的。放在插件 `src/shared/` 导出的 `states` 里，两半都拿它当键，
 * 比如 `ctx.state.get(recentFolders)`。归哪个插件由框架从调用方认，声明里没有插件 id。
 */
export interface StateDefinition<Schema extends z.ZodType = z.ZodType> extends StateSpec<Schema> {
  readonly [DEFAULT_VALUE]: z.output<Schema>;
  /** 这份声明的读取器：同一份 JSON 只解析、冻结一次，之后每次给同一个对象。 */
  readonly [READ_VALUE]: StateValueReader<Schema>;
}

const definitions = new WeakSet<object>();
// 没存过、读不出 revision 时它是 0：第一次写成功就是 1
const NO_REVISION = 0;
const FIRST_VERSION = 1;

/**
 * 一份状态现在的读数。`value` 是给插件用的：按声明解析过、冻结的，读不懂时是默认值；`json` 是存着、传着的原样，
 * 读不懂时是默认值的 JSON；`revision` 没存过、读不出来时是 0。
 */
export interface StateReading<Schema extends z.ZodType = z.ZodType> {
  readonly value: z.output<Schema>;
  readonly json: JsonValue;
  readonly revision: number;
}

/** 默认值的 JSON：没存过、读不懂时传出去、当现在的样子报给客户端的就是它。 */
function defaultStateJson<Schema extends z.ZodType>(
  definition: StateDefinition<Schema>,
): JsonValue {
  return jsonValueSchema.parse(JSON.parse(JSON.stringify(defaultStateValue(definition))));
}

// 每份声明记着上一次读的那份 JSON 和读出来的值：JSON 还是同一个对象时就不用再解析（React 的快照要求引用不变）
function readerOf<Schema extends z.ZodType>(schema: Schema): StateValueReader<Schema> {
  let lastStored: unknown;
  let lastValue: z.output<Schema> | undefined;
  return (stored) => {
    if (lastValue !== undefined && Object.is(lastStored, stored)) {
      return { value: lastValue };
    }
    const parsed = schema.safeParse(stored);
    if (!parsed.success) {
      return { error: parsed.error };
    }
    lastStored = stored;
    lastValue = deepFreeze(parsed.data);
    return { value: lastValue };
  };
}

/** 值的 JSON 文字；`undefined` 表示存不成 JSON（顶层是 `undefined`、函数，或者里面有循环、BigInt）。 */
function jsonTextOf(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    // 抛错的原因（循环、BigInt）调用方用不上：它只分得成、存不成
    return undefined;
  }
}

function invalidStateValue<Schema extends z.ZodType>(
  definition: StateDefinition<Schema>,
  reason: string,
): RemoteError {
  return new RemoteError({
    code: 'INVALID_INPUT',
    message: `状态 ${definition.name} 的新值${reason}`,
  });
}

// JSON 里只有数组和对象能装东西，冻结它们就够
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

/**
 * 算出默认值，顺手查它存得下吗。zod 遇到 `undefined` 直接给 `.default(…)` 里写的那个值、不过规则，所以再按声明过一遍
 * （写 `.default({})` 的这时才补上里面各项的默认值）；然后存成 JSON、再按声明读一遍，读出来的存下来要跟原来的一样。
 * `z.date()` 这种存成字符串、再读就不合声明的过不了。过得了的给冻结的那一份。
 * @throws 没有默认值、默认值不合声明、默认值存不成 JSON 时
 */
function storableDefaultOf<Schema extends z.ZodType>(spec: StateSpec<Schema>): z.output<Schema> {
  const declared = spec.schema.safeParse(undefined);
  if (!declared.success) {
    throw new Error(`状态 ${spec.name} 没有默认值：schema 的顶层要写 .default(…)`, {
      cause: declared.error,
    });
  }
  const normalized = spec.schema.safeParse(declared.data);
  if (!normalized.success) {
    throw new Error(
      `状态 ${spec.name} 的默认值不合自己的规则（${prettifyError(normalized.error)}）`,
      { cause: normalized.error },
    );
  }
  const notStorableMessage = `状态 ${spec.name} 的默认值存不成 JSON：存下来再按声明读一遍就不是它了`;
  const text = jsonTextOf(normalized.data);
  if (text === undefined) {
    throw new Error(notStorableMessage);
  }
  const reread = spec.schema.safeParse(jsonValueSchema.parse(JSON.parse(text)));
  if (!reread.success || jsonTextOf(reread.data) !== text) {
    throw new Error(notStorableMessage);
  }
  return deepFreeze(reread.data);
}

/**
 * 声明一份状态（需求 0110）。默认值取 `schema` 顶层 `.default(…)` 写的那个值，按声明过一遍。
 * 定义时就查名字（写法和长度）、版本、有没有默认值、默认值存不存得成 JSON，不对当场抛错。
 * 造出来的声明是冻结的：状态名就是 host 上的文件名，造好以后不能被改成能跑出目录的样子。
 * @throws 名字不合写法或者太长、版本不是正整数、没有默认值、默认值存不成 JSON 时
 */
export function defineState<Schema extends z.ZodType>(
  spec: StateSpec<Schema>,
): StateDefinition<Schema> {
  const isVersionValid = Number.isInteger(spec.version) && spec.version >= FIRST_VERSION;
  if (!isVersionValid) {
    throw new Error(`状态 ${spec.name} 的版本要是正整数`);
  }
  if (spec.name.length > STATE_NAME_MAX_LENGTH) {
    throw new Error(`状态名太长了，最多 ${STATE_NAME_MAX_LENGTH} 个字符`);
  }
  if (!isStateName(spec.name)) {
    throw new Error(`状态名 ${spec.name} 要写成小写字母、数字和短横线，字母开头`);
  }
  const definition: StateDefinition<Schema> = Object.freeze({
    name: spec.name,
    version: spec.version,
    schema: spec.schema,
    [DEFAULT_VALUE]: storableDefaultOf(spec),
    [READ_VALUE]: readerOf(spec.schema),
  });
  definitions.add(definition);
  return definition;
}

/** 是不是 {@link defineState} 给的声明。 */
export function isStateDefinition(value: unknown): value is StateDefinition {
  return typeof value === 'object' && value !== null && definitions.has(value);
}

/**
 * 插件在 `shared/` 里导出的 `states` 写得对不对：一个数组，里面都是 {@link defineState} 给的声明，名字不重复。
 * 写错的由 host 记诊断 `invalid-manifest`，整份不登记。
 */
export function isStatesDeclaration(value: unknown): value is readonly StateDefinition[] {
  if (!Array.isArray(value) || !value.every(isStateDefinition)) {
    return false;
  }
  const names = value.map((state) => state.name);
  return new Set(names).size === names.length;
}

/**
 * 调用方拿来的声明跟登记的那一份是不是同一个状态：只比版本。名字不用比：调用方是按「插件 id + 状态名」找到登记的
 * 那一份，再拿它来比。规则（schema）是不是同一个对象也不用比：契约本来就是「值的规则变了就把 `version` 加一」，
 * 而模块重新执行一遍（热重载、换代数）会建出新的规则对象，版本不变就还是同一个状态。
 */
export function isSameStateVersion(first: StateDefinition, second: StateDefinition): boolean {
  return first.version === second.version;
}

/** 声明的默认值：冻结的，每次是同一个对象。 */
export function defaultStateValue<Schema extends z.ZodType>(
  definition: StateDefinition<Schema>,
): z.output<Schema> {
  return definition[DEFAULT_VALUE];
}

/**
 * 存着的一份 JSON 按声明读出来给插件用。host 和客户端的 `get` 都走它：值没变（还是同一份 JSON）时每次给同一个冻结的
 * 对象；读不懂的给默认值，不记日志——这份 JSON 收下的时候已经记过了。
 */
export function parseStateJson<Schema extends z.ZodType>(
  definition: StateDefinition<Schema>,
  stored: unknown,
): z.output<Schema> {
  if (stored === undefined) {
    return defaultStateValue(definition);
  }
  const reading = definition[READ_VALUE](stored);
  return 'value' in reading ? reading.value : defaultStateValue(definition);
}

/**
 * 存着的一份值按声明读出来：读得懂的给冻结的值；读不懂的记一条日志、给默认值。客户端收 host 的快照走它，host 读文件
 * 走 {@link readStoredState}。`warn` 收的是说明原因的一句话。
 */
export function readStateValue<Schema extends z.ZodType>(
  definition: StateDefinition<Schema>,
  stored: unknown,
  warn: (message: string) => void,
): z.output<Schema> {
  // 没有值不算读得懂：声明顶层写了默认值的，schema 自己会收下 undefined、每次给一份新的
  if (stored === undefined) {
    warn(`状态 ${definition.name} 没有存着的值，先用默认值`);
    return defaultStateValue(definition);
  }
  const reading = definition[READ_VALUE](stored);
  if ('value' in reading) {
    return reading.value;
  }
  warn(unreadableValueMessage(definition, reading.error));
  return defaultStateValue(definition);
}

function unreadableValueMessage(definition: StateDefinition, error: z.ZodError): string {
  return `状态 ${definition.name} 存着的值不合声明（${prettifyError(error)}），先用默认值`;
}

/** 存下来的一份状态，host 文件里的样子：声明的版本、写成功的次数（revision）、值。 */
export const storedStateSchema = stateSnapshotSchema.extend({
  version: z.number().int().positive(),
});

/** 存下来的一份状态，见 {@link storedStateSchema}。 */
export type StoredState = z.output<typeof storedStateSchema>;

/**
 * host 读文件里的那份：读得懂的按声明解析；不是这个样子、版本跟声明不一样、值不合声明的都记日志、用默认值。
 * 文件留着不动，下一次写整份覆盖。revision 读得出来就照用：拿着旧快照来改的要比较不过才对。
 * 没存过（`stored` 是 `undefined`）不算错，不记日志。
 */
export function readStoredState<Schema extends z.ZodType>(
  definition: StateDefinition<Schema>,
  stored: unknown,
  warn: (message: string) => void,
): StateReading<Schema> {
  const unreadable = (revision: number): StateReading<Schema> => ({
    value: defaultStateValue(definition),
    json: defaultStateJson(definition),
    revision,
  });
  if (stored === undefined) {
    return unreadable(NO_REVISION);
  }
  const record = storedStateSchema.safeParse(stored);
  if (!record.success) {
    warn(
      `状态 ${definition.name} 存下来的不是一份状态（要有 version、revision、value），先用默认值`,
    );
    return unreadable(NO_REVISION);
  }
  if (record.data.version !== definition.version) {
    warn(
      `状态 ${definition.name} 存下来的版本是 ${record.data.version}，声明的是 ${definition.version}，先用默认值`,
    );
    return unreadable(record.data.revision);
  }
  const reading = definition[READ_VALUE](record.data.value);
  if ('error' in reading) {
    warn(unreadableValueMessage(definition, reading.error));
    return unreadable(record.data.revision);
  }
  return { value: reading.value, json: record.data.value, revision: record.data.revision };
}

/**
 * 校验要写进去的新值，给存得下、传得动的 JSON：先过一遍 JSON（`undefined` 的项丢掉），再按声明校验，最后量大小。
 * 存下去、发出去的都是过完 JSON 的原值，不是 schema 解析出来的东西。
 * @throws `RemoteError`（`INVALID_INPUT`）存不成 JSON、不合声明、超过 {@link STATE_VALUE_MAX_BYTES} 时
 */
export function parseStateValue<Schema extends z.ZodType>(
  definition: StateDefinition<Schema>,
  candidate: unknown,
): JsonValue {
  const text = jsonTextOf(candidate);
  if (text === undefined) {
    throw invalidStateValue(definition, '存不成 JSON');
  }
  const value = jsonValueSchema.parse(JSON.parse(text));
  const parsed = definition.schema.safeParse(value);
  if (!parsed.success) {
    throw invalidStateValue(definition, `不合声明（${prettifyError(parsed.error)}）`);
  }
  if (stateValueBytes(value) > STATE_VALUE_MAX_BYTES) {
    throw invalidStateValue(definition, `太大：超过了 ${STATE_VALUE_MAX_BYTES} 个字节`);
  }
  return value;
}

/** updater 交回的新值的类型：声明收的输入，不能是 `undefined`。 */
export type StateUpdate<Schema extends z.ZodType> = Exclude<z.input<Schema>, undefined>;

/** updater：拿到现在的值，交回新的值。接口、host、客户端用同一个。 */
export type StateUpdater<Schema extends z.ZodType> = (
  current: z.output<Schema>,
) => StateUpdate<Schema>;

/**
 * 两端 `watch` 共用的一段：把一次登记挂成调用方 fiber 上的副作用，调用方的上下文销毁（插件卸掉、模型销毁）时
 * 自动取消；交回的取消函数可以调多次。`register` 登记监听，交回取消它的函数。
 */
export function registerOnCaller(
  ctx: Context,
  label: string,
  register: () => () => void,
): () => void {
  const cancel = ctx.effect(register, label);
  return () => {
    void cancel();
  };
}

/**
 * 插件状态 `ctx.state`（需求 0110）：插件自己记的东西，存在 host 上，重开还在，别的窗口改了也通知。host 和客户端是
 * 同一个接口，归哪个插件由框架从调用方认。用 {@link defineState} 的声明当键。
 * 用户要看、要改、可能同步的进配置（`ctx.config`）；页签自己的内容走模型的 `persisted`。
 */
export interface StateStore {
  /**
   * 现在的值，按声明校验过；没存过、读不懂时是默认值。值没变时每次给同一个对象，它是冻结的：要改就 {@link StateStore.update}。
   * @throws `RemoteError`（`PERMISSION_DENIED`）认不出调用方是哪个插件时
   */
  get<Schema extends z.ZodType>(state: StateDefinition<Schema>): z.output<Schema>;
  /**
   * 值变了就调 `listener`，由调用方再 {@link StateStore.get}；别的窗口、后台半改的也算（host 上 revision 变了也会调，
   * 客户端只在值变了时调）。
   * 返回取消的函数；调用方的上下文销毁时（插件卸掉、模型销毁）自动取消。两条路都可以调多次。
   * @throws `RemoteError`（`PERMISSION_DENIED`）认不出调用方是哪个插件时
   */
  watch<Schema extends z.ZodType>(state: StateDefinition<Schema>, listener: () => void): () => void;
  /**
   * 整份换掉：`updater` 拿到现在的值，交回新的值。客户端可能因为别的窗口刚改过而重跑 `updater`，它不能有副作用。
   * 返回时 `get` 已经是新值。
   * @throws `RemoteError`（Promise 失败）：新值存不成 JSON、不合声明、太大 `INVALID_INPUT`；重了几次还是跟别的窗口
   * 对不上 `CONFLICT`；客户端没连上本机 host `UNAVAILABLE`；认不出调用方是哪个插件 `PERMISSION_DENIED`
   */
  update<Schema extends z.ZodType>(
    state: StateDefinition<Schema>,
    updater: StateUpdater<Schema>,
  ): Promise<void>;
}

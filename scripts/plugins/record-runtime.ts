/**
 * 记录登记的运行时（需求 0241，设计第 3.3 节）：打包命令把它和插件的两侧入口、`shared` 入口打成一个 Node 包，在子进程里
 * 跑。用替身 ctx 把两侧的 `apply` 各跑一遍，只记不做；插件代码、sdk、zod 在同一个包里，契约里的 schema 才认得出来。
 * 记下的东西写成 JSON 交回打包命令（`RECORDING_FILE` 那个文件），由打包命令跟源清单合起来、核对。
 */
import { writeFileSync } from 'node:fs';
import { PLUGIN_API_LEVELS, z } from '@openatelier/sdk';

/** 一侧：前端部分 `page`、后台部分 `host`。 */
export type RecordedSide = 'page' | 'host';

/** 提供的一个服务：契约描述按设计第 3.2 节读出来。 */
export interface RecordedService {
  readonly name: string;
  readonly version: string;
  readonly contract: {
    readonly name: string;
    readonly version: string;
    readonly allow?: readonly string[];
    readonly methods: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly topics: Readonly<Record<string, { readonly sequence: string }>>;
  };
}

/** 一侧 `apply` 里登记的东西。 */
export interface SideRecording {
  readonly components: readonly { readonly type: string; readonly accepts?: string[] }[];
  readonly cardTypes: readonly Readonly<Record<string, unknown>>[];
  readonly services: readonly RecordedService[];
  readonly extensions: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;
  readonly uses: readonly string[];
}

/** 记录的结果：每一侧的登记、入口导出的口子契约（`entry` 已经读成 JSON Schema），或者哪一步失败了。 */
export type Recording =
  | {
      readonly ok: true;
      readonly sides: Partial<Record<RecordedSide, SideRecording>>;
      readonly extensionPoints: Readonly<
        Record<string, { readonly version: string; readonly entry: Record<string, unknown> }>
      >;
    }
  | { readonly ok: false; readonly step: string; readonly message: string };

/** 插件的一个入口模块：`apply` 和别的导出。 */
type EntryModule = Readonly<Record<string, unknown>>;

/** 生成的入口交给记录器的东西：每个入口怎么 import（import 失败算这一部分顶层出错）。 */
export interface RecordInput {
  readonly pluginId: string;
  readonly outputFile: string;
  readonly page?: () => Promise<EntryModule>;
  readonly host?: () => Promise<EntryModule>;
  readonly shared?: () => Promise<EntryModule>;
}

const PACKAGING_VERSION = '0.0.0';
const PACKAGING_CHANNEL = 'alpha';

class RecordingError extends Error {
  readonly step: string;

  constructor(step: string, message: string) {
    super(message);
    this.step = step;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// 碰到替身没有的成员就报出来：打包时只有设计定的那几样，别的（DOM、host 的东西）都等触发后才有
function strict<Value extends object>(path: string, value: Value): Value {
  return new Proxy(value, {
    get(target, property, receiver) {
      if (typeof property === 'symbol' || Reflect.has(target, property)) {
        return Reflect.get(target, property, receiver);
      }
      throw new Error(`打包时没有 ${path}.${property}：登记以外的事要等插件触发以后再做`);
    },
  });
}

// 只留能写成数据的静态字段：函数、组件这些运行时登记的部分去掉
function staticFieldsOf(entry: unknown): Record<string, unknown> {
  return z.record(z.string(), z.unknown()).parse(JSON.parse(JSON.stringify(entry)));
}

const contractSchema = z.object({
  name: z.string(),
  version: z.string(),
  allow: z.array(z.string()).optional(),
  methods: z.record(
    z.string(),
    z.object({
      risk: z.string(),
      allow: z.array(z.string()).optional(),
      requiresGesture: z.literal(true).optional(),
    }),
  ),
  topics: z.record(z.string(), z.object({ sequence: z.string() })),
});

function describeContract(contract: unknown): RecordedService {
  const parsed = contractSchema.parse(contract);
  const methods = Object.fromEntries(
    Object.entries(parsed.methods).map(([name, method]) => [
      name,
      {
        risk: method.risk,
        ...(method.allow === undefined ? {} : { allow: method.allow }),
        ...(method.requiresGesture === undefined ? {} : { requiresGesture: true }),
      },
    ]),
  );
  const topics = Object.fromEntries(
    Object.entries(parsed.topics).map(([name, topic]) => [name, { sequence: topic.sequence }]),
  );
  const description = {
    name: parsed.name,
    version: parsed.version,
    ...(parsed.allow === undefined ? {} : { allow: parsed.allow }),
    methods,
    topics,
  };
  return { name: parsed.name, version: parsed.version, contract: description };
}

interface MutableRecording {
  readonly components: { type: string; accepts?: string[] }[];
  readonly cardTypes: Record<string, unknown>[];
  readonly services: RecordedService[];
  readonly extensions: Record<string, Record<string, unknown>[]>;
  readonly uses: string[];
}

function emptyRecording(): MutableRecording {
  return { components: [], cardTypes: [], services: [], extensions: {}, uses: [] };
}

const UNSUBSCRIBE = (): void => undefined;

function serviceFacade(name: string): object {
  return strict(`ctx.services.use('${name}')`, {
    call: () => Promise.reject(new Error(`打包时不调服务 ${name}`)),
    subscribe: () => UNSUBSCRIBE,
    status: () => ({ state: 'offline', reason: '打包中' }),
    onStatus: () => UNSUBSCRIBE,
  });
}

function extensionReader(): object {
  return strict('ctx.extensions.read()', {
    items: () => [],
    load: () => Promise.resolve(undefined),
    activate: () => Promise.resolve(),
    subscribe: () => UNSUBSCRIBE,
  });
}

function sharedMembers(side: RecordedSide, input: RecordInput, recording: MutableRecording) {
  return {
    self: strict('ctx.self', { id: input.pluginId, version: PACKAGING_VERSION }),
    app: strict('ctx.app', {
      version: PACKAGING_VERSION,
      channel: PACKAGING_CHANNEL,
      pluginApi: PLUGIN_API_LEVELS[side],
      keyboardPlatform: 'mac',
    }),
    services: strict('ctx.services', {
      provide: (contract: unknown) => {
        recording.services.push(describeContract(contract));
        return { setCapability: UNSUBSCRIBE, withdraw: UNSUBSCRIBE };
      },
      use: (name: string) => {
        recording.uses.push(name);
        return serviceFacade(name);
      },
    }),
    extensions: strict('ctx.extensions', {
      read: () => extensionReader(),
      contribute: (point: string, entry: unknown) => {
        const entries = recording.extensions[point] ?? [];
        entries.push(staticFieldsOf(entry));
        recording.extensions[point] = entries;
      },
    }),
  };
}

function pageMembers(recording: MutableRecording) {
  return {
    components: strict('ctx.components', {
      register: (component: { id: string; accepts?: readonly string[] }) => {
        const accepts = [...(component.accepts ?? [])];
        recording.components.push(
          accepts.length === 0 ? { type: component.id } : { type: component.id, accepts },
        );
        return () => Promise.resolve();
      },
    }),
    cardTypes: strict('ctx.cardTypes', {
      register: (cardType: unknown) => {
        recording.cardTypes.push(staticFieldsOf(cardType));
        return () => Promise.resolve();
      },
    }),
  };
}

// 后台 ctx 的这几样打包时都还没有：读配置、存取密钥、找工作区都等插件触发以后（需求 0252 给后台加了 config）
function hostMembers() {
  return {
    config: strict('ctx.config', {}),
    secrets: strict('ctx.secrets', {}),
    paths: strict('ctx.paths', {}),
  };
}

function stubContextOf(side: RecordedSide, input: RecordInput, recording: MutableRecording) {
  const sideMembers = side === 'page' ? pageMembers(recording) : hostMembers();
  return strict('ctx', { ...sharedMembers(side, input, recording), ...sideMembers });
}

async function importPart(step: string, load: () => Promise<EntryModule>): Promise<EntryModule> {
  try {
    return await load();
  } catch (error) {
    throw new RecordingError(step, `模块顶层出错（顶层不能碰 DOM、window）：${messageOf(error)}`);
  }
}

function runApply(side: RecordedSide, module: EntryModule, input: RecordInput): SideRecording {
  const { apply } = module;
  if (typeof apply !== 'function') {
    throw new RecordingError(side, '入口要导出 apply(ctx)');
  }
  const recording = emptyRecording();
  let result: unknown;
  try {
    result = Reflect.apply(apply, undefined, [stubContextOf(side, input, recording)]);
  } catch (error) {
    throw new RecordingError(side, `apply 出错：${messageOf(error)}`);
  }
  if (result instanceof Promise) {
    throw new RecordingError(side, 'apply 要同步做完登记：不能是 async，也不能返回 Promise');
  }
  return recording;
}

function isExtensionPointContract(
  value: unknown,
): value is { name: string; version: string; entry: z.ZodType } {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate: Readonly<Record<string, unknown>> = { ...value };
  return (
    typeof candidate['name'] === 'string' &&
    typeof candidate['version'] === 'string' &&
    candidate['entry'] instanceof z.ZodType
  );
}

function extensionPointsOf(modules: readonly EntryModule[]) {
  const points: Record<string, { version: string; entry: Record<string, unknown> }> = {};
  for (const value of modules.flatMap((module) => Object.values(module))) {
    if (isExtensionPointContract(value)) {
      points[value.name] = { version: value.version, entry: z.toJSONSchema(value.entry) };
    }
  }
  return points;
}

async function record(input: RecordInput): Promise<Recording> {
  const shared = input.shared === undefined ? {} : await importPart('shared', input.shared);
  const page = input.page === undefined ? undefined : await importPart('page', input.page);
  const host = input.host === undefined ? undefined : await importPart('host', input.host);
  const sides: Partial<Record<RecordedSide, SideRecording>> = {};
  if (page !== undefined) {
    sides.page = runApply('page', page, input);
  }
  if (host !== undefined) {
    sides.host = runApply('host', host, input);
  }
  const modules = [shared, page ?? {}, host ?? {}];
  return { ok: true, sides, extensionPoints: extensionPointsOf(modules) };
}

/** 生成的入口调它：记录，把结果写进 `outputFile`，然后退出进程。失败也写结果，不抛。 */
export async function recordAndWrite(input: RecordInput): Promise<void> {
  let result: Recording;
  try {
    result = await record(input);
  } catch (error) {
    const step = error instanceof RecordingError ? error.step : 'record';
    result = { ok: false, step, message: messageOf(error) };
  }
  writeFileSync(input.outputFile, JSON.stringify(result));
  // 插件顶层留下的计时器、监听会让进程退不了，被当成超时（一审 S4）；结果写好了就退
  process.exit(0);
}

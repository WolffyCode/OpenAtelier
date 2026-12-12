import {
  displayTextSchema,
  pluginIdSchema,
  pluginKindSchema,
  pluginProblemSchema,
  type DisplayText,
  type PluginDiagnosticInfo,
  type PluginId,
  type PluginKind,
} from '@openatelier/protocol';
import type { PluginDiagnosticCode } from '@openatelier/sdk';
import { z } from 'zod';

/**
 * 插件仓的 `installed.json`（需求 0238「设计」第 6 条、0239，设计第 10.6 节）：每个插件装着哪一版、上一版、是不是试用中、
 * 停没停用。状态机 `nextInstalled(state, event) → { state, effects }` 是纯函数；副作用当成数据回给插件仓去做。
 * 格式号 1，对不上就当没有（不做兼容）。
 */
export const INSTALLED_FORMAT = 1;

/** 装着的一版：名字、图标、确认过的能力指纹记在每个版本上，退回时跟着版本走。 */
const installedVersionSchema = z.object({
  version: z.string(),
  fingerprint: z.string(),
  /** 这一版转正过。 */
  isProven: z.boolean(),
  name: displayTextSchema,
  icon: z.string().optional(),
  /** 装这一版时你确认过的能力指纹。 */
  confirmedCapabilities: z.string(),
});

/** 装着的一版，见 {@link installedVersionSchema}。 */
type InstalledVersion = z.output<typeof installedVersionSchema>;

/** 装着的一个插件。仓库插件不进 installed.json，所以来源没有 `repo`。 */
const installedPluginSchema = z.object({
  kind: pluginKindSchema,
  origin: z.enum(['market', 'local', 'bundled']),
  current: installedVersionSchema,
  previous: installedVersionSchema.optional(),
  /** 后台部分正在第一次跑、还没撑过 90 秒。 */
  trial: z
    .object({ version: z.string(), generation: z.number().int(), since: z.string() })
    .optional(),
  /** 跳过的版本：自动换回时记，总清单再推它就不提示。 */
  skipped: z.string().optional(),
  isEnabled: z.boolean(),
  disabledReason: z.enum(['you', 'problem']).optional(),
  problem: pluginProblemSchema.optional(),
  /** 系统插件自动换回过。 */
  fallback: z
    .object({
      bad: z.string(),
      now: z.enum(['previous', 'none']),
      /** 为什么换回：起不来的那几种只有码；加载前核出文件被改过的带原因的参数（`reason`、`file`，需求 0260）。 */
      problem: pluginProblemSchema,
    })
    .optional(),
});

/** 装着的一个插件，见 {@link installedPluginSchema}。 */
type InstalledPlugin = z.output<typeof installedPluginSchema>;

/** 卸载过的插件：市场里显示「以前装过」用；个人插件的名字、图标只能从这里来。 */
const uninstalledPluginSchema = z.object({
  kind: z.enum(['official', 'personal']),
  name: displayTextSchema,
  icon: z.string().optional(),
  lastVersion: z.string(),
  at: z.string(),
});

/** `installed.json` 整份。 */
export const installedStateSchema = z.object({
  format: z.literal(INSTALLED_FORMAT),
  plugins: z.record(pluginIdSchema, installedPluginSchema),
  uninstalled: z.record(pluginIdSchema, uninstalledPluginSchema),
});

/** `installed.json` 整份，见 {@link installedStateSchema}。 */
export type InstalledState = z.output<typeof installedStateSchema>;

/** 插件现在的来源；仓库插件不进 installed.json。 */
type InstalledOrigin = InstalledPlugin['origin'];

/** 状态机的事件，每种对应设计第 10.6 节的一条边（注释里是第几条）。 */
export type StoreEvent =
  | {
      readonly type: 'placed';
      readonly id: PluginId;
      readonly version: string;
      readonly fingerprint: string;
      readonly kind: PluginKind;
      readonly origin: InstalledOrigin;
      readonly name: DisplayText;
      readonly icon?: string;
      readonly confirmedCapabilities: string;
      /**
       * 有意退回到旧的那份：本地导入「版本过低」强制覆盖、「同号不同内容」替换的是上一个（需求 0256 出入第 5 条、一审 S2）。
       * 被换下的那一版记成跳过的版本，跟第 10 条一个口径。
       */
      readonly isDowngrade?: boolean;
    } // 1
  | {
      readonly type: 'trial-started';
      readonly id: PluginId;
      readonly version: string;
      readonly generation: number;
      readonly at: string;
    } // 2
  | { readonly type: 'trial-passed'; readonly id: PluginId; readonly version: string } // 4
  | { readonly type: 'page-started'; readonly id: PluginId; readonly version: string } // 5
  | {
      readonly type: 'failed';
      readonly id: PluginId;
      readonly version: string;
      readonly problem: PluginDiagnosticInfo;
      readonly at: string;
    } // 6
  | {
      readonly type: 'damaged';
      readonly id: PluginId;
      readonly version: string;
      readonly problem: PluginDiagnosticInfo;
      readonly at: string;
    } // 加载前核不过（需求 0260，设计第 10.2 节）
  | { readonly type: 'host-stopping' } // 7
  | { readonly type: 'host-starting'; readonly at: string } // 8
  | { readonly type: 'enabled' | 'disabled'; readonly id: PluginId } // 9
  | { readonly type: 'rolled-back' | 'reloaded' | 'removed'; readonly id: PluginId } // 10、11、12
  | {
      readonly type: 'uninstalled';
      readonly id: PluginId;
      readonly shouldTrashData: boolean;
      readonly at: string;
    } // 13
  | { readonly type: 'uninstalled-dismissed'; readonly id: PluginId }; // 14

/** 状态机要插件仓去做的事。删目录、移废纸篓之前插件仓一律先解除只读；移不进废纸篓的挪进 `trash-pending/`。 */
export type StoreEffect =
  | { readonly type: 'delete-version'; readonly id: PluginId; readonly version: string }
  | { readonly type: 'start'; readonly id: PluginId; readonly version: string }
  | { readonly type: 'stop'; readonly id: PluginId }
  | { readonly type: 'trash-version'; readonly id: PluginId; readonly version: string }
  | { readonly type: 'trash-data'; readonly id: PluginId }
  | { readonly type: 'trash-secrets'; readonly id: PluginId }
  | { readonly type: 'cancel-operations'; readonly id: PluginId };

/** 什么都没装时的 `installed.json`。 */
export function emptyInstalled(): InstalledState {
  return { format: INSTALLED_FORMAT, plugins: {}, uninstalled: {} };
}

// 交叉而不是 Extract：退回、重新加载、移除共用一种事件，Extract 按整个类型字段比，挑不出其中一种
type EventOf<Type extends StoreEvent['type']> = StoreEvent & { readonly type: Type };

/** 改了就回副作用（可能是空的）；没改回 `undefined`，`nextInstalled` 据此原样交回旧的那份。 */
type Change = StoreEffect[] | undefined;

function versionRecordOf(event: EventOf<'placed'>): InstalledVersion {
  const record: InstalledVersion = {
    version: event.version,
    fingerprint: event.fingerprint,
    isProven: false,
    name: event.name,
    confirmedCapabilities: event.confirmedCapabilities,
  };
  return event.icon === undefined ? record : { ...record, icon: event.icon };
}

// 第 1 条：新版本成了现在用的，原来的挪成上一个；比上一个更旧的那一版目录直接删（主人定的例外，它随时能重新拿到）。
// 有意退回到旧的那份（`isDowngrade`：版本过低强制覆盖、同号不同内容替换的是上一个），被换下的记成跳过的版本（业务机制第五稿
// 第 5.2 节「记成退回掉的」，跟第 10 条一个口径）；按比较结果定，不按版本号推：换通道按版本号也可能变小，可它不记
function place(draft: InstalledState, event: EventOf<'placed'>): Change {
  const { id, kind, origin } = event;
  const current = versionRecordOf(event);
  delete draft.uninstalled[id];
  const existing = draft.plugins[id];
  if (existing === undefined) {
    draft.plugins[id] = { kind, origin, current, isEnabled: true };
    return [];
  }
  const isSameVersion = existing.current.version === event.version;
  const dropped = isSameVersion ? undefined : existing.previous;
  if (!isSameVersion) {
    existing.previous = existing.current;
  }
  if (event.isDowngrade === true) {
    existing.skipped = existing.current.version;
  }
  existing.current = current;
  existing.kind = kind;
  existing.origin = origin;
  delete existing.trial;
  delete existing.fallback;
  if (existing.skipped === event.version) {
    delete existing.skipped;
  }
  // 「有问题」停用的是旧版本的问题，换了版本就解除；你自己停的不动
  if (existing.disabledReason === 'problem') {
    existing.isEnabled = true;
    delete existing.disabledReason;
    delete existing.problem;
  }
  const isDroppedStillUsed = dropped === undefined || dropped.version === event.version;
  return isDroppedStillUsed ? [] : [{ type: 'delete-version', id, version: dropped.version }];
}

// 第 2 条：后台部分第一次跑这一版，先记 `trial` 再起
function startTrial(draft: InstalledState, event: EventOf<'trial-started'>): Change {
  const plugin = draft.plugins[event.id];
  const isUnprovenCurrent = plugin?.current.version === event.version && !plugin.current.isProven;
  if (plugin === undefined || !isUnprovenCurrent) {
    return undefined;
  }
  plugin.trial = { version: event.version, generation: event.generation, since: event.at };
  return [];
}

// 第 4 条：试用满 90 秒转正。只从「试用中」出发：起不来已经删了 trial，迟到的「满 90 秒」不能把它转正
function passTrial(draft: InstalledState, event: EventOf<'trial-passed'>): Change {
  const plugin = draft.plugins[event.id];
  if (plugin?.trial?.version !== event.version) {
    return undefined;
  }
  plugin.current.isProven = true;
  delete plugin.trial;
  return [];
}

// 第 5 条：页面报这一版在某个窗口起好了。「只有前端部分」由调的一方判断，installed.json 不记插件有几半
function provePage(draft: InstalledState, event: EventOf<'page-started'>): Change {
  const plugin = draft.plugins[event.id];
  const isUnprovenCurrent = plugin?.current.version === event.version && !plugin.current.isProven;
  if (plugin === undefined || !isUnprovenCurrent) {
    return undefined;
  }
  plugin.current.isProven = true;
  return [];
}

interface Failure {
  readonly id: PluginId;
  readonly problem: PluginDiagnosticInfo;
  readonly at: string;
}

// 第 6 条的系统插件那一半：有上一个就换回它、跳过坏版本并删掉它的目录；没有就只记下来，等你更新软件
function fallBack(plugin: InstalledPlugin, failure: Failure): StoreEffect[] {
  const bad = plugin.current.version;
  const problem = { code: failure.problem.code, at: failure.at };
  const previous = plugin.previous;
  if (previous === undefined) {
    plugin.fallback = { bad, now: 'none', problem };
    return [];
  }
  plugin.current = previous;
  delete plugin.previous;
  plugin.skipped = bad;
  plugin.fallback = { bad, now: 'previous', problem };
  return [
    { type: 'delete-version', id: failure.id, version: bad },
    { type: 'start', id: failure.id, version: previous.version },
  ];
}

// 第 6 条：起不来。系统插件自动换回；自定义插件停用、记原因，不自动退回
function failPlugin(plugin: InstalledPlugin, failure: Failure): StoreEffect[] {
  delete plugin.trial;
  if (plugin.kind === 'system') {
    return fallBack(plugin, failure);
  }
  plugin.isEnabled = false;
  plugin.disabledReason = 'problem';
  plugin.problem = { ...failure.problem, at: failure.at };
  return [{ type: 'stop', id: failure.id }];
}

function fail(draft: InstalledState, event: EventOf<'failed'>): Change {
  const plugin = draft.plugins[event.id];
  if (plugin?.current.version !== event.version) {
    return undefined;
  }
  return failPlugin(plugin, event);
}

// 加载前核不过（需求 0260，设计第 10.2 节）：只有系统插件、留着上一个时换回它，别的不记（核不过只记在插件服务这次运行的表里，
// 盘上的文件是唯一的真相）。跟第 6 条不同：这一版本身没毛病、坏的是盘上这一份，不记跳过的版本（记了「更新」这条修复的路就堵上
// 了）；坏的那份可能是有人动过、想留着看的，进废纸篓不直接删
function markDamaged(draft: InstalledState, event: EventOf<'damaged'>): Change {
  const plugin = draft.plugins[event.id];
  const previous = plugin?.previous;
  const isFallingBack =
    plugin?.kind === 'system' && plugin.current.version === event.version && previous !== undefined;
  if (!isFallingBack) {
    return undefined;
  }
  plugin.current = previous;
  delete plugin.previous;
  delete plugin.trial;
  plugin.fallback = {
    bad: event.version,
    now: 'previous',
    problem: { ...event.problem, at: event.at },
  };
  return [{ type: 'trash-version', id: event.id, version: event.version }];
}

// 第 7 条：正常退出前先删掉所有 `trial`，没撑到 90 秒判不了好坏，下次触发时重新试用
function stopHost(draft: InstalledState): Change {
  const trialPlugins = Object.values(draft.plugins).filter((plugin) => plugin.trial !== undefined);
  if (trialPlugins.length === 0) {
    return undefined;
  }
  for (const plugin of trialPlugins) {
    delete plugin.trial;
  }
  return [];
}

// 第 8 条：启动时还留着 `trial`，说明上次崩在这一版试用中，照第 6 条处理
function startHost(draft: InstalledState, event: EventOf<'host-starting'>): Change {
  const crashed = Object.entries(draft.plugins).flatMap(([id, plugin]) => {
    const trial = plugin.trial;
    return trial === undefined ? [] : [{ id, plugin, version: trial.version }];
  });
  if (crashed.length === 0) {
    return undefined;
  }
  return crashed.flatMap(({ id, plugin, version }) => {
    const code: PluginDiagnosticCode = 'crashed-during-trial';
    const problem = { code, params: { version } };
    return failPlugin(plugin, { id, problem, at: event.at });
  });
}

// 第 9 条：你点停用、启用，只给自定义插件
function setEnabled(draft: InstalledState, event: EventOf<'enabled' | 'disabled'>): Change {
  const plugin = draft.plugins[event.id];
  if (plugin === undefined || plugin.kind === 'system') {
    return undefined;
  }
  if (event.type === 'disabled') {
    if (!plugin.isEnabled) {
      return undefined;
    }
    plugin.isEnabled = false;
    plugin.disabledReason = 'you';
    return [{ type: 'stop', id: event.id }];
  }
  if (plugin.isEnabled) {
    return undefined;
  }
  plugin.isEnabled = true;
  delete plugin.disabledReason;
  delete plugin.problem;
  return [];
}

// 第 10 条：你点回到上一个版本：两版对调，被换下的记成跳过的版本。起不来被自动停用的，回去就能用（第 6 条「你可以手动回到
// 上一个版本」、验收 15）；你自己停的照旧停着
function rollBack(draft: InstalledState, event: EventOf<'rolled-back'>): Change {
  const plugin = draft.plugins[event.id];
  const previous = plugin?.previous;
  if (plugin === undefined || previous === undefined) {
    return undefined;
  }
  plugin.skipped = plugin.current.version;
  plugin.previous = plugin.current;
  plugin.current = previous;
  delete plugin.trial;
  if (plugin.disabledReason === 'problem') {
    plugin.isEnabled = true;
    delete plugin.disabledReason;
    delete plugin.problem;
  }
  return [];
}

// 第 11 条：你点重新加载（自动停用的那个）
function reload(draft: InstalledState, event: EventOf<'reloaded'>): Change {
  const plugin = draft.plugins[event.id];
  if (plugin?.disabledReason !== 'problem') {
    return undefined;
  }
  plugin.isEnabled = true;
  delete plugin.disabledReason;
  delete plugin.problem;
  return [];
}

function versionsOf(plugin: InstalledPlugin): string[] {
  const versions = [plugin.current.version];
  if (plugin.previous !== undefined) {
    versions.push(plugin.previous.version);
  }
  return versions;
}

// 第 12 条：总清单和安装包里都没有的系统插件：版本目录直接删（软件自己的东西），数据进废纸篓
function remove(draft: InstalledState, event: EventOf<'removed'>): Change {
  const plugin = draft.plugins[event.id];
  if (plugin?.kind !== 'system') {
    return undefined;
  }
  delete draft.plugins[event.id];
  const deletions = versionsOf(plugin).map((version): StoreEffect => ({
    type: 'delete-version',
    id: event.id,
    version,
  }));
  return [
    { type: 'stop', id: event.id },
    ...deletions,
    { type: 'trash-data', id: event.id },
    { type: 'trash-secrets', id: event.id },
  ];
}

// 第 13 条：卸载，只给自定义插件：两个版本目录、密钥进废纸篓，勾了的话配置和状态也进；留一条「卸载过」的记录。密钥不管勾没勾
// 都进：它只按插件 id 认人，留着的话别人做的、id 相同的插件装上就拿得到（需求 0254 出入第 4 条）
function uninstall(draft: InstalledState, event: EventOf<'uninstalled'>): Change {
  const plugin = draft.plugins[event.id];
  if (plugin === undefined || plugin.kind === 'system') {
    return undefined;
  }
  const { name, icon, version } = plugin.current;
  const record = { kind: plugin.kind, name, lastVersion: version, at: event.at };
  draft.uninstalled[event.id] = icon === undefined ? record : { ...record, icon };
  delete draft.plugins[event.id];
  const trashes = versionsOf(plugin).map((trashed): StoreEffect => ({
    type: 'trash-version',
    id: event.id,
    version: trashed,
  }));
  const dataTrash: StoreEffect[] = event.shouldTrashData
    ? [{ type: 'trash-data', id: event.id }]
    : [];
  return [
    { type: 'cancel-operations', id: event.id },
    { type: 'stop', id: event.id },
    ...trashes,
    { type: 'trash-secrets', id: event.id },
    ...dataTrash,
  ];
}

// 第 14 条：你在市场里点「不再显示」
function dismissUninstalled(
  draft: InstalledState,
  event: EventOf<'uninstalled-dismissed'>,
): Change {
  if (draft.uninstalled[event.id] === undefined) {
    return undefined;
  }
  delete draft.uninstalled[event.id];
  return [];
}

type Handlers = {
  readonly [Type in StoreEvent['type']]: (draft: InstalledState, event: EventOf<Type>) => Change;
};

const HANDLERS: Handlers = {
  placed: place,
  'trial-started': startTrial,
  'trial-passed': passTrial,
  'page-started': provePage,
  failed: fail,
  damaged: markDamaged,
  'host-stopping': stopHost,
  'host-starting': startHost,
  enabled: setEnabled,
  disabled: setEnabled,
  'rolled-back': rollBack,
  reloaded: reload,
  removed: remove,
  uninstalled: uninstall,
  'uninstalled-dismissed': dismissUninstalled,
};

function applyEvent<Type extends StoreEvent['type']>(
  draft: InstalledState,
  event: EventOf<Type>,
): Change {
  const handle: Handlers[Type] = HANDLERS[event.type];
  return handle(draft, event);
}

/**
 * 状态机：照设计第 10.6 节的 14 条边、加上加载前核不过（需求 0260）改 `installed.json`，回要插件仓去做的事。不改传进来的那份；不认识的插件、
 * 跟现在这一版对不上的事件（比如旧版本迟到的「起不来」）什么都不改，原样交回同一个对象、没有副作用。
 */
export function nextInstalled(
  state: InstalledState,
  event: StoreEvent,
): { state: InstalledState; effects: StoreEffect[] } {
  const draft = structuredClone(state);
  const effects = applyEvent(draft, event);
  if (effects === undefined) {
    return { state, effects: [] };
  }
  return { state: draft, effects };
}

/** 读 `installed.json` 的结果：`isReadable` 为假时内容当成空的，插件仓不动任何版本目录。 */
export interface InstalledReading {
  readonly state: InstalledState;
  readonly isReadable: boolean;
}

/**
 * 把 `installed.json` 的内容读成记录。`undefined` 是文件不存在：什么都没装过，读得出。不是 JSON、格式号不对、
 * 字段不对都当成空的，并标明读不出（不做兼容）。
 */
export function readInstalled(text: string | undefined): InstalledReading {
  if (text === undefined) {
    return { state: emptyInstalled(), isReadable: true };
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    // 不是 JSON（写坏了、被改过）：跟格式不对一样当成读不出
    return { state: emptyInstalled(), isReadable: false };
  }
  const parsed = installedStateSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return { state: emptyInstalled(), isReadable: false };
  }
  return { state: parsed.data, isReadable: true };
}

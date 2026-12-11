# 0238 插件机制骨架：先定下的接口

> **状态：** 已完成
> **分支：** `feat/skeleton-interfaces`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件机制第二版的骨架分两条线并行写（维护者 2026-12-10 确认《插件机制实现方案》）。两条线要照同一套类型和 schema 写：插件清单第 2 版、插件包、总清单的插件条目、`installed.json` 和状态机、协议 2 的帧、门面和扩展点、内核的 `openatelier.shell/plugins` 服务、密钥、插件文件的地址。这份是方案里的「块 A：先定下的接口」，作为第一份需求合进集成分支，后面的每一份都从它开始。

这份**只有 schema 和类型、没有实现**。现在在用的旧东西（清单第 1 版、`plugins` 契约、协议 1 的帧、ctx 现在的形状……）原样留着：一换掉，现有的实现就编译不过，要过门禁就得顺手写实现。所以新东西用最终的名字放进最终的文件，旧东西由接手的那份需求在**同一次改动里**换掉并删干净，见下面「旧东西由谁删」。新旧并存只在集成分支上，合回 `alpha` 前全部删完（维护者 2026-12-10 定）。

## 用户场景

1. 线 2 写插件仓（K4）、协议 2（K15）时，`import` 这里的 schema 和类型；线 1 写打包（K2）、注册（K5）、中介（K6）、装和更新（K9）时也一样。两边对同一个东西的理解只有这一份。
2. 写到同名、还在用的那几样（`openatelier.shell/plugins` 契约、协议 2 的帧、门面、`ProvidedService`、`installed.json` 的状态机、密钥文件）时，照这份「设计」一节冻结的写法落代码；跟设计不一样先报协调的一方。
3. 审核员按「旧东西由谁删」那张表核每一份：接手的那份删干净了没有。

## 验收标准

- [x] A1：服务名、扩展点名同一条规则：`<插件 id>/<短名>`，短名用短横线写法（`openatelier.shell/app-update` 合，`alice.x/myBoard` 不合）；还没搬走的老短名照旧是小驼峰；扩展点名必须带插件 id。`defineService` 按它报错，`defineExtensionPoint` 共用同一个判断。
- [x] A2：`defineService` 必须写版本（`大.小`），可以写 `allow`；方法可以写 `allow`、`requiresGesture: true`；这几样都留在契约对象上。现有 12 处 `defineService` 都补上 `version: '1.0'`。
- [x] A3：契约四档风险换确认卡三档只有一张表 `confirmRiskOf`：`read` → 低、`safe` → 中、`destructive`、`privileged` → 高。
- [x] A4：源清单第 2 版、产物清单的 schema 在 `packages/protocol/src/plugin-manifest.ts`：演示卡的源清单读得通；第 1 版、分类不在表里、分类超过两个、服务名是小驼峰、版本不是 `大.小`、`kind` 写了 `system` 以外的都不收；产物清单的文件指纹必须是 sha256。保留的插件 id `openatelier.shell`、保留字段表都在这个文件。
- [x] A5：总清单的插件条目逐条解析，不认识的 `kind` 只让这一条读不通；软件条目的 `pluginApi` 用 `pluginApiRangeSchema`（只此一份），加可选的 `hostPluginApi`。
- [x] A6：`openatelier.shell/plugins` 的零件（注册表的一条和增量、插件列表和增量、确认卡和增量、插件提示）、协议号范围 `PROTOCOL_RANGE`、能力表 `PROTOCOL_FEATURES`（空）、插件种类和来源、sdk 的扩展点契约和读口子的类型、密钥 API 的类型、能力自检的 `CapabilityReport`、两侧的插件接口级别 `PLUGIN_API_LEVELS` 都在代码里，从各包的入口导出。
- [x] A7：「设计」一节冻结了这份没落代码的几样，写明由哪份需求落：`openatelier.shell/plugins` 契约（K9）、协议 2 的三个帧（K15）、门面的 `ServiceStatus`（K15）和两侧门面（K6）、`ProvidedService`（K6）、ctx 的新形状（K5、K6、K14）、`installed.json` 和状态机（K4）、密钥文件（K14）、六个函数的签名。
- [x] A8：「旧东西由谁删」的表一个不漏；《插件机制实现方案》第 6.5 节合回 `alpha` 的条件加一条「这张表全部打勾，grep 不到旧名字」。
- [x] A10：清单 schema 守住安全边界：保留的 id、`kind: system` 不是我们的前缀、提供或声明别人名下的服务、口子、组件、写了保留字段、`takes` 不是插件 id、包里的文件路径跑出包外（`..`、绝对路径、反斜杠、空段、控制字符、不是 NFC）都不收；带中文和空格的路径能过。
- [x] A11：`openatelier.shell` 名下的服务不写 `allow` 就声明不了。
- [x] A9：类型检查、没人用的代码（knip）、现有测试全过：只加新东西，现有的行为一点不变。

## 设计

### 已经落进代码的

| 东西                                                                                                                                                                                                                                                                                                                                                                                                                                         | 在哪                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 名字规则 `isServiceName`（改短横线）、`isExtensionPointName`；`defineService` 的 `version`、`allow`（`openatelier.shell` 名下的服务不写就抛错），rpc 的 `allow`、`requiresGesture`；`RISKS`、`TOPIC_SEQUENCES`、`CONFIRM_RISKS`、`confirmRiskOf`、`contractVersionSchema`；`agents.respond` 写了 `allow: ['system', 'official']`                                                                                                             | `packages/protocol/src/contract.ts`、`agents.ts` |
| `PLUGIN_KINDS`、`PLUGIN_ORIGINS`、`RESERVED_PLUGIN_IDS`、`OFFICIAL_PLUGIN_ID_PREFIX`                                                                                                                                                                                                                                                                                                                                                         | `packages/protocol/src/plugin-kinds.ts`          |
| `pluginIdSchema`（从 `plugins.ts` 挪过来，跟别的 id 放在一起）、`PluginId`                                                                                                                                                                                                                                                                                                                                                                   | `packages/protocol/src/ids.ts`                   |
| 源清单、产物清单（共用一个字段表和同一条规矩：id 不是保留的、系统插件的 id 以前缀开头、提供的服务、开的口子、组件都在自己名下、保留字段不许写）、静态登记、服务的契约描述、扩展点说明书、条目（含 `takes`）、包里的文件路径 `isPluginFilePath`、不认识的字段 `unknownManifestFields`（打包严、运行时宽，共用这一个判断）、`SOURCE_MANIFEST_FORMAT = 2`、`MARKET_CATEGORIES`、`RESERVED_SOURCE_FIELDS`、`CUSTOM_FIELD_PREFIX`、`PLUGIN_PARTS` | `packages/protocol/src/plugin-manifest.ts`       |
| `pluginApiRangeSchema`；`appEntrySchema` 的 `pluginApi` 用它、加 `hostPluginApi`                                                                                                                                                                                                                                                                                                                                                             | `packages/protocol/src/release-index.ts`         |
| 总清单的插件条目 `pluginEntrySchema`、`requiredPluginSchema`；外层形状 `plugins.<id>.<通道>` 写在注释里                                                                                                                                                                                                                                                                                                                                      | `packages/protocol/src/plugin-entry.ts`          |
| 注册表的一条和增量、插件列表和增量、确认卡和增量、能力行、能力自检 `capabilityReportSchema`、问题记录 `pluginProblemSchema`、插件提示                                                                                                                                                                                                                                                                                                        | `packages/protocol/src/plugins.ts`（文件后半）   |
| `protocolRangeSchema`（`min ≤ max`）、`PROTOCOL_RANGE = { min: 2, max: 2 }`                                                                                                                                                                                                                                                                                                                                                                  | `packages/protocol/src/frames.ts`                |
| `PROTOCOL_FEATURES`（空表）                                                                                                                                                                                                                                                                                                                                                                                                                  | `packages/protocol/src/features.ts`              |
| `defineExtensionPoint`、`ExtensionPointContract`、`EntryOf`、`RuntimeOf`、`ExtensionItem`、`ExtensionPointReader`                                                                                                                                                                                                                                                                                                                            | `packages/sdk/src/extensions.ts`                 |
| `SecretsApi`、`SecretListing`                                                                                                                                                                                                                                                                                                                                                                                                                | `packages/sdk/src/secrets.ts`                    |
| `secretNameSchema`、`secretRefSchema`、`SecretRef`、`secretRefOf`、`parseSecretRef`（需求 0248 落；`SecretRef` 原在 sdk 的 `secrets.ts`，挪到这里由 schema 打品牌，sdk 整包转出）                                                                                                                                                                                                                                                            | `packages/protocol/src/secrets.ts`               |
| `PLUGIN_API_LEVELS = { host: { level: 2, minLevel: 2 }, page: { level: 2, minLevel: 2 } }`                                                                                                                                                                                                                                                                                                                                                   | `packages/sdk/src/plugin-api.ts`                 |

### 冻结、由后面的需求落代码的

落代码时跟这里不一样，先报协调的一方。

**1. 内核服务 `openatelier.shell/plugins`（K3 落整个契约和 `registry` 话题、`reportPageStart`，同一次改动删掉旧的 `pluginsContract`；别的方法 K9 实现，写在 `packages/protocol/src/plugins.ts`）**

```ts
const gesture = { requiresGesture: true } as const;
export const pluginsContract = defineService('openatelier.shell/plugins', {
  version: '1.0',
  allow: ['system'],
  methods: {
    check: defineRpc({ input: emptySchema, output: emptySchema, risk: 'read', describe }),
    install: defineRpc({
      input: z.object({ ids: z.array(pluginIdSchema) }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe,
    }),
    update: defineRpc({
      input: z.object({ ids: z.array(pluginIdSchema) }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe,
    }),
    importLocal: defineRpc({
      input: z.object({ source: z.object({ kind: z.literal('path'), path: z.string() }) }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe,
    }),
    rollback: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe,
    }),
    uninstall: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: operationOutput,
      risk: 'destructive',
      ...gesture,
      describe,
    }),
    confirm: defineRpc({
      input: z.object({
        cardId: z.string(),
        unchecked: z.array(pluginIdSchema),
        shouldTrashData: z.boolean().optional(),
      }),
      output: emptySchema,
      risk: 'privileged',
      ...gesture,
      describe,
    }),
    cancel: defineRpc({
      input: z.object({ operationId: z.string() }),
      output: emptySchema,
      risk: 'safe',
      describe,
    }),
    setEnabled: defineRpc({
      input: z.object({ id: pluginIdSchema, enabled: z.boolean() }),
      output: emptySchema,
      risk: 'privileged',
      ...gesture,
      describe,
    }),
    reload: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: emptySchema,
      risk: 'safe',
      ...gesture,
      describe,
    }),
    dismissUninstalled: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: emptySchema,
      risk: 'safe',
      describe,
    }),
    openLog: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: emptySchema,
      risk: 'read',
      describe,
    }),
    dismissNotice: defineRpc({
      input: z.object({ noticeId: z.string() }),
      output: emptySchema,
      risk: 'safe',
      describe,
    }),
    activate: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: emptySchema,
      risk: 'safe',
      allow: [],
      describe,
    }),
    reportPageStart: defineRpc({
      input: z.object({
        id: pluginIdSchema,
        version: z.string(),
        generation: z.number().int(),
        outcome: z.union([z.literal('started'), z.object({ failed: pluginDiagnosticSchema })]),
      }),
      output: emptySchema,
      risk: 'safe',
      allow: [],
      describe,
    }),
  },
  topics: {
    registry: defineTopic({
      args: emptySchema,
      snapshot: z.array(registryEntrySchema),
      event: registryChangesSchema,
      sequence: 'host',
      describe,
    }),
    list: defineTopic({
      args: emptySchema,
      snapshot: pluginListSchema,
      event: pluginListChangesSchema,
      sequence: 'host',
      describe,
    }),
    confirmCards: defineTopic({
      args: emptySchema,
      snapshot: z.array(confirmCardSchema),
      event: confirmCardChangesSchema,
      sequence: 'host',
      describe,
    }),
  },
});
// operationOutput = z.object({ operationId: z.string() })：装、更新、导入、退回、卸载马上回，不等下载和校验
```

`registry` 只在装、更新、退回、启用、停用、卸载、换代数时变，页面的 `PluginTable` 只订它；`list` 只有「界面插件」页签订。会改东西的只有 `confirm`、`setEnabled`、`reload`。旧的 `installed` 话题删掉，它的活由 `registry` 接。

**2. 协议 2 的三个帧（K15 落，写进 `packages/protocol/src/frames.ts`，同一次改动删掉协议 1 的帧和 `PROTOCOL_VERSION`）**

```ts
{ t: 'hello', protocol: ProtocolRange, features: string[], credential, clientId, client: { kind, version } }
{ t: 'welcome', protocol: number /* 交集里最高的 */, features: string[], hostId, hostEpoch, hostVersion, role,
  services: Record<string, ServiceStatus>, plugins: RegistryEntry[], pluginApi: { host: PluginApiRange, page: PluginApiRange },
  safeMode: boolean }                                            // 字段一律必填
{ t: 'hello.rejected', reason: 'bad-credential' | 'protocol-mismatch', host: { protocol: ProtocolRange, version: string } }
```

**3. 服务状态 `ServiceStatus`（K15 落，换掉 `frames.ts` 现在的 `serviceStatusSchema`、`ServiceStatus`；`welcome.services` 和 `host.status` 话题都用它）**

```ts
type ServiceStatus =
  | { state: 'starting' | 'online' | 'updating'; version?: string }
  | { state: 'offline' | 'missing'; reason: DisplayText }
  | { state: 'incompatible'; wanted: string; provided: string }
  | { state: 'unavailable'; reason: DisplayText };
```

**4. 两侧门面和 `ProvidedService`（类型由需求 0243 先落在 sdk 子路径 `@openatelier/sdk/plugin-context`；K6 落实现，同一次改动删掉 `remote.ts` 的 `ProvidedService` 和 `ctx.remote`、把子路径并回主入口）**

```ts
interface PageServiceFacade<C extends ServiceContract> {
  // 页面上用 host 的服务，入参带 hostId
  call<M extends MethodOf<C>>(
    method: M,
    input: WithHost<InputOf<C, M>>,
    options?: CallOptions,
  ): Promise<OutputOf<C, M>>;
  subscribe<T extends TopicOf<C>>(
    topic: T,
    args: WithHost<ArgsOf<C, T>>,
    listener: TopicListener<C, T>,
  ): () => void;
  status(hostId: HostId): ServiceStatus;
  onStatus(listener: (hostId: HostId, status: ServiceStatus) => void): () => void;
}
interface LocalServiceFacade<C extends ServiceContract> {
  // host 上用 host 的服务，不带 hostId
  call<M extends MethodOf<C>>(
    method: M,
    input: InputOf<C, M>,
    options?: CallOptions,
  ): Promise<OutputOf<C, M>>;
  subscribe<T extends TopicOf<C>>(
    topic: T,
    args: ArgsOf<C, T>,
    listener: TopicListener<C, T>,
  ): () => void;
  status(): ServiceStatus;
  onStatus(listener: (status: ServiceStatus) => void): () => void;
}
interface ProvidedService {
  setCapability(report: CapabilityReport): void;
  withdraw(): void;
}
```

**5. ctx 的新形状（类型由需求 0243 先落在 sdk 子路径 `@openatelier/sdk/plugin-context`；K5 落 `app.pluginApi`；K6 落 `services`、`extensions`；K14 落 `secrets`、删 `paths.secrets`）**

两侧拆开：页面上 `use` 回 `PageServiceFacade`（入参带 `hostId`，监听收 `(hostId, status)`），主机上回 `LocalServiceFacade`。回两者的联合类型的话，`onStatus` 的监听函数会变成两种参数的交集，设计第 5.2 节的例子编不过。

```ts
interface PluginContextBase {
  // 两侧共有
  readonly self: PluginSelf;
  readonly app: {
    version: string;
    channel: ReleaseChannel;
    pluginApi: PluginApiRange;
    keyboardPlatform: KeyboardPlatform;
  };
  readonly extensions: {
    read<P extends ExtensionPointContract>(
      name: string,
    ): ExtensionPointReader<EntryOf<P>, RuntimeOf<P>>;
    contribute<P extends ExtensionPointContract>(
      name: string,
      entry: EntryOf<P> & RuntimeOf<P>,
    ): void;
  };
}
interface PagePluginContext extends PluginContextBase {
  readonly services: {
    use<C extends ServiceContract>(name: string): PageServiceFacade<C>; // 不在 requires 里就抛「没有声明」
    provide<C extends ServiceContract>(
      contract: C,
      impl: ImplOf<C>,
      options?: { capability?: CapabilityReport },
    ): ProvidedService;
  };
  readonly components: ComponentRegistry;
  readonly cardTypes: CardTypeRegistry;
}
interface HostPluginContext extends PluginContextBase {
  readonly services: {
    use<C extends ServiceContract>(name: string): LocalServiceFacade<C>;
    provide<C extends ServiceContract>(
      contract: C,
      impl: ImplOf<C>,
      options?: { capability?: CapabilityReport },
    ): ProvidedService;
  };
  readonly secrets: SecretsApi;
  readonly paths: { readonly privateWorkspaces: string };
}
```

**6. `installed.json` 和状态机（K4 落，写进 `packages/host-core/src/plugins/store/installed-record.ts`）**

这份没落代码：放进 host-core 又没人用，knip 报「没人用的文件」；插件仓和状态机都是 K4 写，它就是第一个用的。

**读不出怎么办**：`installed.json` 读不出、格式号不对时当成空的，**不动任何版本目录**；启动时清孤儿只在读得出时做，清也是移进废纸篓，不直接删。

```ts
/**
 * 插件仓的 `installed.json`（需求 0238，设计第 10.6 节）：每个插件装着哪一版、上一版、是不是试用中、停没停用。
 * 状态机 `nextInstalled(state, event) → { state, effects }` 是纯函数，由 K4 写在这个文件里；副作用当成数据回给插件仓去做。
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
  problem: pluginProblemSchema.optional(), // protocol 的那一份，不另写
  /** 系统插件自动换回过。 */
  fallback: z
    .object({
      bad: z.string(),
      now: z.enum(['previous', 'none']),
      problem: pluginProblemSchema.omit({ params: true }),
    })
    .optional(),
});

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

/** 状态机的事件，每种对应设计第 10.6 节的一条边（注释里是第几条）。 */
export type StoreEvent =
  | {
      readonly type: 'placed';
      readonly id: PluginId;
      readonly version: string;
      readonly fingerprint: string;
      readonly kind: PluginKind;
      readonly origin: 'market' | 'local' | 'bundled';
      readonly name: DisplayText;
      readonly icon?: string;
      readonly confirmedCapabilities: string;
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
  | { readonly type: 'cancel-operations'; readonly id: PluginId };

export function nextInstalled(
  state: InstalledState,
  event: StoreEvent,
): { state: InstalledState; effects: StoreEffect[] };
```

**7. 密钥文件（K14 落，写进 `packages/host-core/src/secrets/secret-store.ts`，`SecretStore` 也在这个文件）**

```ts
/**
 * 一个插件的密钥文件 `$OPENATELIER_HOME/secrets/plugins/<插件 id>.json`（需求 0238，设计第 5.7 节）：权限 600、目录 700、
 * 不加密。`SecretStore` 由 K14 写在这个文件里。格式号对不上就当没有。
 */
export const SECRET_FILE_FORMAT = 1;

/** 密钥文件的格式：只有这个文件读写它，不导出（需求 0248，knip 不许没人用的导出）。 */
const secretFileSchema = z.object({
  format: z.literal(SECRET_FILE_FORMAT),
  secrets: z.record(z.string(), z.object({ value: z.string(), updatedAt: z.string() })),
});
```

密钥的名字和引用（K14 落进 `packages/protocol/src/secrets.ts`，sdk 和 host 共用）：

```ts
export const secretNameSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/); // 不含 /，所以引用能拆开
// 引用写成 `secret:<插件 id>/<名字>`：去掉 `secret:` 以后按第一个 `/` 拆，前半核 isPluginId、后半核 secretNameSchema
export const secretRefSchema = z.string().refine(拆得开).brand<'SecretRef'>();
export type SecretRef = z.output<typeof secretRefSchema>;
```

**8. 函数签名**

| 函数                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 落在                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 由谁                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `nextInstalled(state: InstalledState, event: StoreEvent): { state: InstalledState; effects: StoreEffect[] }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `packages/host-core/src/plugins/store/installed-record.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | K4                                      |
| `negotiateProtocol(client: unknown, host: ProtocolRange): { protocol: number } \| { rejected: ProtocolRange }`：不是 `{ min, max }` 的形状（协议 1 的客户端发来的数字）或者交集为空都拒，否则取交集里最高的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `packages/protocol/src/frames.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | K15                                     |
| `hasFeature(welcome: Welcome, name: keyof typeof PROTOCOL_FEATURES): boolean`，每个功能只在一处调                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `packages/protocol/src/features.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | K15                                     |
| `unpackPluginPackage(zip: string, stagingRoot: string, options?: { expectedSha256?: string }): Promise<Unpacked \| Rejected>`：给了 `expectedSha256`（在线装一定给，本地导入不给）就先算整包 sha256 比对，对不上直接回 `package-mismatch`（`field: sha256`，跟核包第一关同一个判断 `packageHashProblem`），不进 zip 解析；算哈希和解析用同一个句柄；按条目流式解压写盘（wx），边写边算 CRC，超过写的长度立刻停。拆到 `staging/unpack-<随机>/`，`Unpacked` 是 `{ ok: true, directory, sha256 }`（带包本身的 sha256，第一关用），`Rejected` 是 `{ ok: false, problem }`（诊断 `bad-package`）。拒绝对路径、`..`、符号链接、目录项以外的特殊文件、不合 `isPluginFilePath` 的路径、重名（protocol 的 `firstDuplicatePluginFile`：按 NFC 加不分大小写比，APFS 默认两样都不分，`Page.js` 和 `page.js` 在盘上是同一个文件；一个文件又被当成别的文件的上级目录也算）、坏的 zip、解开后超过大小或文件数上限；拒了不留目录                                                                                                                                                                                                                                                                                                                   | Rejected>`：拒绝对路径、`..`、符号链接、目录项以外的特殊文件、不合 `isPluginFilePath`的路径、重名（protocol 的`firstDuplicatePluginFile`：按 NFC 加不分大小写比，APFS 默认两样都不分，`Page.js`和`page.js` 在盘上是同一个文件；一个文件又被当成别的文件的上级目录也算）                                                                                                                                                                                                                                                                                                                                                                                                         | `@openatelier/host-core/plugin-package` | K2  |
| `verifyPluginPackage(unpacked: Unpacked, expectation: { publicKey: string \| null; listed?: { id: PluginId; entry: PluginEntry; platform: string }; pluginApi: { host: PluginApiRange; page: PluginApiRange } }): Promise<VerifyResult>`，`VerifyResult` 是 `{ ok: true, manifest, kind }` 或 `{ ok: false, problem }`：五关——① 包的 sha256 跟条目里这台主机该取的文件（`pluginFileOf(entry, platform)`，protocol 的 `plugin-entry.ts`，先找自己的平台、没有再找 `any`）一样；② ③ 签名、每个文件和多余文件，调下一行 K4 的 `verifyPluginFiles`，用它回的清单和签名情况，不另读、不另核；④ 跟条目一致（id、版本、指纹、种类）和身份（`openatelier.` 开头没有我们的签名就拒，仓库插件不经这一步；`kind: system` 要 id 前缀、我们的签名、总清单条目是 system 三条同时满足，本地导入没有条目、系统插件一律拒；第三版安装包自带的系统插件没有总清单条目，到 0181 时第三条改成「总清单条目或安装包自带清单是 system」；有我们的签名是官方，没有是个人）；⑤ 接口级别（两侧各核 `minLevel ≤ 用的级别 ≤ level`）。**依赖和 `allow` 不在这里核**，在 K9 装那一步核：那里才有注册表和每个提供方的契约描述，`installed.json` 只记版本，查不了服务版本和 `allow`                                                                                | null; entry?: PluginEntry; pluginApi: { host: PluginApiRange; page: PluginApiRange } }): Promise<VerifyResult>`：五关——包的 sha256；签名、每个文件和多余文件（第二、三关调下一行 K4 的 `verifyPluginFiles`，不另写）；跟条目一致和身份（`openatelier.` 开头没有我们的签名就拒，仓库插件不经这一步；`kind: system`要 id 前缀、我们的签名、总清单条目是 system 三条同时满足；第三版安装包自带的系统插件没有总清单条目，到 0181 时第三条改成「总清单条目或安装包自带清单是 system」）；接口级别（两侧各核`minLevel ≤ 用的级别 ≤ level`）。**依赖和 `allow` 不在这里核**，在 K9 装那一步核：那里才有注册表和每个提供方的契约描述，`installed.json`只记版本，查不了服务版本和`allow` | 同上                                    | K2  |
| `verifyPluginFiles(dir: string, publicKey: string \| null): Promise<{ ok: true; manifest: ProductManifest; signature: 'valid' \| 'unsigned' \| 'unchecked' } \| { ok: false; problem: 'signature' \| 'file-hash' \| 'extra-file' \| 'missing-file' \| 'symlink' \| 'bad-path' \| 'duplicate' \| 'bad-manifest'; file?: string }>`：核 `plugin.sig`（签的是 `plugin.json` 的原始字节，先于清单核）、`plugin.json` 的 `files` 里每个文件的 sha256、不许多余文件、不许符号链接；路径和重名跟解包同一条规则（protocol 的 `isPluginFilePath`、`firstDuplicatePluginFile`）。`publicKey` 为 null（开发版）时不核签名、其余照核。过了回读好的产物清单和签名的情况：`valid` 是用那把公钥核得过，`unsigned` 是没有 `plugin.sig`，`unchecked` 是有 `plugin.sig` 但没有公钥可核（开发版），装的那一步按它核身份；没过回原因和是哪个文件（跟文件无关的原因不带 `file`），`plugin.json` 不是合规的产物清单是 `bad-manifest`。目录不在、读不了时原样抛系统错误。对任意字节核签名的 `signatureOf(signatureFileBytes: Buffer): Buffer \| undefined`、`isSignedBy(bytes: Buffer, signature: Buffer, publicKey: string): boolean` 也由 K4 从 `release-signing.ts` 导出（方案第 5 节写的线 A 代码）。插件仓加载前核（K4）和核包（K2）都调它，只此一份 | `packages/host-core/src/plugins/store/verify-files.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | K4                                      |
| `pluginFilesBase(hostId: HostId, context: PageContext): string \| undefined`（`PageContext` 是 `{ origin, localHostId }`）：提供页面的那台 host（本机 host）回 `<页面的源>/plugins/`，别的 host 回 undefined；文件地址由同一文件的 `pluginFileUrl(base, { id, version, generation }, file)` 拼，每一段各自 `encodeURIComponent`。用字符串不用 `URL`：client-core 不带 DOM、不带 Node，没有 `URL` 类型（K3 落代码时改，0242 出入第 4 条）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `packages/client-core/src/plugins/plugin-files-base.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | K3                                      |

**9. 内核契约的 `allow` 和亲手点（K15 落）**：K15 把 `config`、`state`、`host`、`appUpdate` 改成全名 `openatelier.shell/<名字>` 时，照《插件扩展能力设计》第 2.8 节给每个写 `allow`（改全名以后不写会被 `defineService` 拒），`openatelier.shell/app-update` 里会装、换软件的方法写 `requiresGesture: true`。`plugins` 由 K9 照第 1 条写。

### 旧东西由谁删

每一行由接手的那份需求在**同一次改动里**换掉并删干净；审核员按这张表核，合回 `alpha` 前全部打勾、grep 不到旧名字。

| 旧东西                                                                                                                                                                                                                                                                               | 在哪                                                                                                                       | 换成                                                                                                                                                                                 | 由谁删                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 清单第 1 版：`PLUGIN_MANIFEST_FORMAT`、`PLUGIN_CATEGORIES`、`PluginCategory`、`MAX_PLUGIN_CATEGORIES`、`RESERVED_MANIFEST_FIELDS`、`CUSTOM_FIELD_PREFIX`、`manifestFieldsSchema`、`PluginManifest`、`MANIFEST_UPGRADES` 里第 1 版那一步、`CONTRIBUTION_KINDS` 和跟它一起的贡献种类表 | `packages/sdk/src/plugin-manifest.ts`                                                                                      | protocol 的 `sourceManifestSchema`、`SOURCE_MANIFEST_FORMAT`、`MARKET_CATEGORIES`、`MAX_MARKET_CATEGORIES`、`RESERVED_SOURCE_FIELDS`、`CUSTOM_FIELD_PREFIX`、`unknownManifestFields` | K3                                                                                                                                                                                                          |
| `RESERVED_PLUGIN_NAMESPACE`、`isReservedPluginId`（诊断 `reserved-namespace`）                                                                                                                                                                                                       | `packages/sdk/src/plugin-manifest.ts`                                                                                      | `OFFICIAL_PLUGIN_ID_PREFIX`（系统插件的 id、正式装时要我们的签名）、`RESERVED_PLUGIN_IDS`（源清单不许用）                                                                            | K3                                                                                                                                                                                                          |
| 服务名的归属 `assertCanProvide`、`CORE_ONLY_SERVICES`                                                                                                                                                                                                                                | `packages/host-core/src/plugins/service-ownership.ts`                                                                      | 清单 schema 里「只能提供自己名下的」，加上 `defineService` 对内核名下的要求                                                                                                          | K3 删 `CORE_ONLY_SERVICES`、把 `assertCanProvide` 简化成「只能提供自己名下的服务」（运行时经 `ctx.remote.provide` 交的服务名还要拦，安全边界不能空着）；K6 换成按产物清单登记的 `ctx.services.provide` 时删 |
| 插件角色 `PLUGIN_ROLES`、`PluginRole`、`isPluginRole`，`PluginCaller.role`                                                                                                                                                                                                           | `packages/sdk/src/plugin-api.ts`                                                                                           | `PLUGIN_KINDS`、`PluginKind`                                                                                                                                                         | K3 删角色表，K6 换 `PluginCaller`（调用时按种类核 `allow`）                                                                                                                                                 |
| `PLUGIN_API_LEVEL`、`PLUGIN_API_MIN_LEVEL` 和 `AppInfo.api`                                                                                                                                                                                                                          | `packages/sdk/src/plugin-api.ts`                                                                                           | `PLUGIN_API_LEVELS`、`app.pluginApi`（`PluginApiRange`）                                                                                                                             | K3 删两个常量，K5 换 `AppInfo`（都已做：0242、0250）                                                                                                                                                        |
| `PLUGIN_SERVICES`、`PluginSide` 里的 `'client'`                                                                                                                                                                                                                                      | `packages/sdk/src/plugin-api.ts`                                                                                           | 新 schema 一律叫 `'page'`                                                                                                                                                            | K5（已删：0250）                                                                                                                                                                                            |
| `PLUGIN_STATES`、`PluginState`、`isStoppedByHost`                                                                                                                                                                                                                                    | `packages/sdk/src/plugin-api.ts`                                                                                           | 设计第 14.6 节的状态集（没有 `failed`、`safe-mode`，多了 `updating`、`damaged`、`shadowed`），插件列表的 `state`                                                                     | K9                                                                                                                                                                                                          |
| `pluginApiSchema`、`PluginApiLevels`（`{ level, min }`）                                                                                                                                                                                                                             | `packages/protocol/src/plugins.ts`                                                                                         | `pluginApiRangeSchema`、`PluginApiRange`（`{ level, minLevel }`）                                                                                                                    | K15                                                                                                                                                                                                         |
| 协议 1 的 `hello`、`welcome`、`hello.rejected` 和 `PROTOCOL_VERSION`                                                                                                                                                                                                                 | `packages/protocol/src/frames.ts`                                                                                          | 「设计」第 2 条、`PROTOCOL_RANGE`                                                                                                                                                    | K15                                                                                                                                                                                                         |
| `serviceStatusSchema`、`serviceStatusesSchema`、`ServiceStatus`（`available`、`reason`）                                                                                                                                                                                             | `packages/protocol/src/frames.ts`                                                                                          | 「设计」第 3 条                                                                                                                                                                      | K15                                                                                                                                                                                                         |
| `pluginsContract`（服务名 `plugins`）、`installed` 话题、`pluginInfoSchema`、`PluginInfo`、`pluginChangesSchema`、`PluginChanges`、`installedListSchema`                                                                                                                             | `packages/protocol/src/plugins.ts`                                                                                         | 「设计」第 1 条和同一文件后半的零件                                                                                                                                                  | K3（需求 0242 出入第 1 条：删了编进页面的插件表，页面只能从 `registry` 话题拿注册表）                                                                                                                       |
| 两半契约级别：`pluginLinkOf`、`PluginLink`、`isPluginLinkUsable`、清单的 `contract`                                                                                                                                                                                                  | `packages/sdk/src/plugin-link.ts`、`packages/client-core/src/hosts/host-connection.ts`                                     | 不换：作废。两半对不对得上看 host 的注册表里有没有这一版这一代                                                                                                                       | K3                                                                                                                                                                                                          |
| 测试夹具不经打包、现构建放进插件仓的帮手：host-core 的 `installFixture`、`scripts/plugins/testing/install-fixture.ts`、testkit 的 `installPluginFixture`、`startHostWithPlugins`                                                                                                     | `packages/host-core/src/plugins/store/testing/install-fixture.ts` 等                                                       | `packPluginFixture` 打包再装（新 ctx 实现以后夹具能经录制打包）                                                                                                                      | K3 加、K6 删                                                                                                                                                                                                |
| `ProvidedService`、`ctx.remote`                                                                                                                                                                                                                                                      | `packages/sdk/src/remote.ts`、`plugin-api.ts`                                                                              | 「设计」第 4、5 条                                                                                                                                                                   | K6                                                                                                                                                                                                          |
| 入口自己导出 `inject`（第 1 版写法：cordis 等这些服务来了才 `apply`；测试夹具 `test-cards`、`demo-backend` 等还在用）                                                                                                                                                                | `packages/host-core/src/plugins/loader/host-loader.ts`、`packages/client-core/src/plugins/page-loader.ts` 的 `inject` 读法 | 第 2 版入口只导出 `apply`，ctx 成员在它之前都挂好（需求 0250 出入第 1 条）                                                                                                           | K5 留、K6 换夹具时删                                                                                                                                                                                        |
| 子路径 `@openatelier/sdk/plugin-context`（需求 0243 先落的门面、`ProvidedService`、`ServiceStatus`、两侧 ctx 的类型；放子路径是因为跟上面几行的旧东西同名，旧的还有冻结中的插件按名字在用）                                                                                          | `packages/sdk/src/plugin-context.ts`、`packages/sdk/package.json` 的 `exports`                                             | 删掉旧的以后并回 sdk 主入口，子路径撤掉；主入口里按话题声明取的旧 `TopicListener`（`hosts.ts`）跟新的按契约取的合成一个名字                                                          | K6（`ServiceStatus` 跟 K15 一起挪进 protocol）                                                                                                                                                              |
| ctx 的 `paths.secrets`                                                                                                                                                                                                                                                               | `packages/sdk/src/plugin-api.ts`                                                                                           | `ctx.secrets`                                                                                                                                                                        | K14（已删：0250 整个拿掉 `ctx.app.paths`，0248 删剩下的注释和 `SECRETS_DIRECTORY`）                                                                                                                         |

只改名字、没有并存的（内核服务改全名 `openatelier.shell/<名字>`、`welcome` 读法）不在这张表里，各自那份需求照方案改。

## 已定的默认

| 默认                                                                                                                                                                                                                                                                                                  | 理由                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 只加新的、不换在用的旧的；同名的几样（`pluginsContract`、协议 2 的帧、`ServiceStatus`、`ProvidedService`）和 host-core 的两份只冻结在上面「设计」一节                                                                                                                                                 | 一换掉现有实现就编译不过，要写实现；同名的放不进同一个包的入口。维护者 2026-12-10 同意，条件是旧东西表、同一次改动删净、合回前全部打勾                                                                                              |
| 源清单、产物清单的 schema 都放 protocol（方案原稿把源清单放 sdk、写 `sourceManifestSchema.extend`）                                                                                                                                                                                                   | sdk 依赖 protocol，protocol 引不到 sdk，扩不出来；两份都是线上数据。方案和代码架构设计已原处改。维护者同意                                                                                                                          |
| 跟 sdk 现有导出撞名的新东西换了名字：`SOURCE_MANIFEST_FORMAT`（不叫 `PLUGIN_MANIFEST_FORMAT`）、`MARKET_CATEGORIES`、`MAX_MARKET_CATEGORIES`、`RESERVED_SOURCE_FIELDS`、`PLUGIN_API_LEVELS`                                                                                                           | sdk 的入口把 protocol 整个转出去，同名时 sdk 自己的那个盖住 protocol 的，读的人分不清；新名字就是最终的名字，旧的由 K3 删。例外是 `CUSTOM_FIELD_PREFIX`：同一个东西挪家（值一样），sdk 入口里那个会盖住 protocol 的，K3 删 sdk 那个 |
| 总清单的插件条目放 `plugin-entry.ts`（方案写 `release-index.ts`）                                                                                                                                                                                                                                     | 它要用清单的 schema，清单又要用总清单的 `appChangeSchema`，放进任何一边都会互相引用                                                                                                                                                 |
| `pluginIdSchema` 从 `plugins.ts` 挪到 `ids.ts`，加 `PluginId` 类型                                                                                                                                                                                                                                    | 跟别的 id 放在一起；清单和 `plugins.ts` 都要用它，留在 `plugins.ts` 会互相引用                                                                                                                                                      |
| 布尔字段一律 `is`、`has`、`can`、`should` 开头：`isTrial`、`isEnabled`、`isInstallable`、`isProven`、`isChecking`、`hasNative`、`canTrashData`（确认卡上有没有那一勾）、`shouldTrashData`（`confirm` 入参、卸载事件）；设计稿原来写 `trial`、`enabled`、`proven`、`native`、`alsoTrashData`，已同步改 | 仓库编程规范；`hasNative` 进线上的总清单条目，发出去就改不了，现在定。`installed.json` 的 `trial` 是一个对象，不是布尔，不改                                                                                                        |
| 线上会长的集合一律收字符串：插件列表的 `state`、`activation`、`operation.kind`、`indexStatus.error.kind`、`disabledReason`、`fallback.now`，确认卡的 `reason`、`change`、`resets[].what`、`trust`                                                                                                     | 照现在 `plugins.ts` 的规矩「只追加」：客户端碰到不认识的值显示「未知」，不让整帧失败（这次 `change` 就长出了 `uninstall`）。只有插件种类 `kind` 固定三种，用枚举；`installed.json` 是 host 自己的文件，用枚举                       |
| 确认卡的信任说明 `trust` 传代码（`page-code`、`host-code`、`not-official`），文案由页面选                                                                                                                                                                                                             | 文案要按界面语言显示，host 不该拼句子                                                                                                                                                                                               |
| 确认卡加 `operationId`、`canTrashData`；`change` 加 `uninstall`；增量都是 `{ changed, removed }`                                                                                                                                                                                                      | 方案第 2.7 节：卸载也出确认卡、勾选在卡上；断线重连按 `operationId` 接上                                                                                                                                                            |
| 卡片种类条目照 sdk 的 `CardTypeDefinition`：`id`、`title`、`icon`、`color`、`defaultSize: { w, h }`、`component`；组件条目 `type`、`accepts`；命令 `id`、`title`、`keys`；主题 `id`、`title`、`tokens`                                                                                                | 方案只写了 `cardTypeSchema` 这些名字没写字段；按设计第 3.2 节的字段表和现有的定义写，字段名跟现有代码一致                                                                                                                           |
| 插件提示 `PluginNotice` 是 `{ id, pluginId, problem: { code, params?, at } }`                                                                                                                                                                                                                         | 方案只写了名字；`dismissNotice(noticeId)` 要一个 id，内容跟 `installed.json` 的 `problem` 同一个形状                                                                                                                                |
| `PLUGIN_ORIGINS` 含 `repo`，`installed.json` 的来源不含                                                                                                                                                                                                                                               | 设计第 14.4 节：仓库插件不进 `installed.json`，但插件列表里要标出来                                                                                                                                                                 |
| 现有 12 处 `defineService` 都写 `version: '1.0'`，版本必填                                                                                                                                                                                                                                            | 设计第 5.2 节：每个契约带版本，三处核；不留「不写就当没有」                                                                                                                                                                         |
| 名字归属、保留 id、保留字段、`takes`、文件路径都写进清单 schema，不留给各份需求各自记得查                                                                                                                                                                                                             | 这几条是安全边界：个人插件的包完全由外面给；写进 schema，打包、装、导入、注册解析同一份清单时都拦得住                                                                                                                               |
| `verifyPluginPackage` 第五关只核接口级别，依赖和 `allow` 交给 K9 装那一步（方案写五关含依赖）                                                                                                                                                                                                         | 核依赖要知道每个提供方的服务版本和 `allow`，只有注册表和产物清单里的契约描述有，`installed.json` 只记版本                                                                                                                           |
| `CapabilityReport` 只在 protocol 一份（`capabilityReportSchema` 推出类型），sdk 经入口整个转出 protocol                                                                                                                                                                                               | 插件列表要用 schema，sdk 要用类型，写两份会走样                                                                                                                                                                                     |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                      |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `packages/protocol/src/contract.test.ts`「服务名、扩展点名的短名用短横线写法（需求 0238）」；`packages/sdk/src/extensions.test.ts`                                                                                            |
| A2       | `packages/protocol/src/contract.test.ts`「契约的版本、只给谁用、亲手点（需求 0238）」；`pnpm typecheck` 过（12 处都补了）                                                                                                     |
| A3       | `packages/protocol/src/contract.test.ts`「契约的四档风险换成确认卡上的三档……」                                                                                                                                                |
| A4       | `packages/protocol/src/plugin-manifest.test.ts`「源清单第 2 版（需求 0238）」「产物清单在源清单上加……」                                                                                                                       |
| A5       | `packages/protocol/src/plugin-manifest.test.ts`「总清单的插件条目逐条解析……」                                                                                                                                                 |
| A6       | `pnpm typecheck`；读代码，各包入口的导出                                                                                                                                                                                      |
| A7、A8   | 读文档；《插件机制实现方案》第 6.5 节                                                                                                                                                                                         |
| A9       | `pnpm check:quick`                                                                                                                                                                                                            |
| A10      | `packages/protocol/src/plugin-manifest.test.ts`「源清单第 2 版」新增九条不收、「产物清单……」四条（files 跑出包外、registrations、provides、contributes.components 在别人名下）、「包里的文件路径」、「x- 开头的自定义字段……」 |
| A11      | `packages/protocol/src/contract.test.ts`「内核的服务……不写 allow 就报错」                                                                                                                                                     |

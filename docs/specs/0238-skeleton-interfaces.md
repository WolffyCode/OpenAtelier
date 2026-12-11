# 0238 插件机制骨架：先定下的接口

> **状态：** 进行中
> **分支：** `feat/skeleton-interfaces`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件机制第二版的骨架分两条线并行写（维护者 2026-12-10 确认《插件机制实现方案》）。两条线要照同一套类型和 schema 写：插件清单第 2 版、插件包、总清单的插件条目、`installed.json` 和状态机、协议 2 的帧、门面和扩展点、内核的 `openatelier.shell/plugins` 服务、密钥、插件文件的地址。这份是方案里的「块 A：先定下的接口」，作为第一份需求合进集成分支，后面的每一份都从它开始。

这份**只有 schema 和类型、没有实现**。现在在用的旧东西（清单第 1 版、`plugins` 契约、协议 1 的帧、ctx 现在的形状……）原样留着：一换掉，现有的实现就编译不过，要过门禁就得顺手写实现。所以新东西用最终的名字放进最终的文件，旧东西由接手的那份需求在**同一次改动里**换掉并删干净，见下面「旧东西由谁删」。新旧并存只在集成分支上，合回 `alpha` 前全部删完（维护者 2026-12-10 定）。

## 用户场景

1. 线 2 写插件仓（K4）、协议 2（K15）时，`import` 这里的 schema 和类型；线 1 写打包（K2）、注册（K5）、中介（K6）、装和更新（K9）时也一样。两边对同一个东西的理解只有这一份。
2. 写到同名、还在用的那几样（`openatelier.shell/plugins` 契约、协议 2 的帧、门面、`ProvidedService`、`installed.json` 的状态机、密钥文件）时，照这份「设计」一节冻结的写法落代码；跟设计不一样先报协调的一方。
3. 审核员按「旧东西由谁删」那张表核每一份：接手的那份删干净了没有。

## 验收标准

- [ ] A1：服务名、扩展点名同一条规则：`<插件 id>/<短名>`，短名用短横线写法（`openatelier.shell/app-update` 合，`alice.x/myBoard` 不合）；还没搬走的老短名照旧是小驼峰；扩展点名必须带插件 id。`defineService` 按它报错，`defineExtensionPoint` 共用同一个判断。
- [ ] A2：`defineService` 必须写版本（`大.小`），可以写 `allow`；方法可以写 `allow`、`requiresGesture: true`；这几样都留在契约对象上。现有 12 处 `defineService` 都补上 `version: '1.0'`。
- [ ] A3：契约四档风险换确认卡三档只有一张表 `confirmRiskOf`：`read` → 低、`safe` → 中、`destructive`、`privileged` → 高。
- [ ] A4：源清单第 2 版、产物清单的 schema 在 `packages/protocol/src/plugin-manifest.ts`：演示卡的源清单读得通；第 1 版、分类不在表里、分类超过两个、服务名是小驼峰、版本不是 `大.小`、`kind` 写了 `system` 以外的都不收；产物清单的文件指纹必须是 sha256。保留的插件 id `openatelier.shell`、保留字段表都在这个文件。
- [ ] A5：总清单的插件条目逐条解析，不认识的 `kind` 只让这一条读不通；软件条目的 `pluginApi` 用 `pluginApiRangeSchema`（只此一份），加可选的 `hostPluginApi`。
- [ ] A6：`openatelier.shell/plugins` 的零件（注册表的一条和增量、插件列表和增量、确认卡和增量、插件提示）、协议号范围 `PROTOCOL_RANGE`、能力表 `PROTOCOL_FEATURES`（空）、插件种类和来源、sdk 的扩展点契约和读口子的类型、密钥 API 的类型、能力自检的 `CapabilityReport`、两侧的插件接口级别 `PLUGIN_API_LEVELS` 都在代码里，从各包的入口导出。
- [ ] A7：「设计」一节冻结了这份没落代码的几样，写明由哪份需求落：`openatelier.shell/plugins` 契约（K9）、协议 2 的三个帧（K15）、门面的 `ServiceStatus`（K15）和两侧门面（K6）、`ProvidedService`（K6）、ctx 的新形状（K5、K6、K14）、`installed.json` 和状态机（K4）、密钥文件（K14）、六个函数的签名。
- [ ] A8：「旧东西由谁删」的表一个不漏；《插件机制实现方案》第 6.5 节合回 `alpha` 的条件加一条「这张表全部打勾，grep 不到旧名字」。
- [ ] A9：类型检查、没人用的代码（knip）、现有测试全过：只加新东西，现有的行为一点不变。

## 设计

### 已经落进代码的

| 东西                                                                                                                                                                                                                          | 在哪                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 名字规则 `isServiceName`（改短横线）、`isExtensionPointName`；`defineService` 的 `version`、`allow`，rpc 的 `allow`、`requiresGesture`；`RISKS`、`TOPIC_SEQUENCES`、`CONFIRM_RISKS`、`confirmRiskOf`、`contractVersionSchema` | `packages/protocol/src/contract.ts`            |
| `PLUGIN_KINDS`（`system`、`official`、`personal`）、`PLUGIN_ORIGINS`（`market`、`local`、`bundled`、`repo`）                                                                                                                  | `packages/protocol/src/plugin-kinds.ts`        |
| `pluginIdSchema`（从 `plugins.ts` 挪过来，跟别的 id 放在一起）、`PluginId`                                                                                                                                                    | `packages/protocol/src/ids.ts`                 |
| 源清单、产物清单、静态登记、服务的契约描述、扩展点说明书、`SOURCE_MANIFEST_FORMAT = 2`、`MARKET_CATEGORIES`、`RESERVED_PLUGIN_IDS`、`RESERVED_SOURCE_FIELDS`、`PLUGIN_PARTS`                                                  | `packages/protocol/src/plugin-manifest.ts`     |
| `pluginApiRangeSchema`；`appEntrySchema` 的 `pluginApi` 用它、加 `hostPluginApi`                                                                                                                                              | `packages/protocol/src/release-index.ts`       |
| 总清单的插件条目 `pluginEntrySchema`                                                                                                                                                                                          | `packages/protocol/src/plugin-entry.ts`        |
| 注册表的一条和增量、插件列表和增量、确认卡和增量、能力行、插件提示                                                                                                                                                            | `packages/protocol/src/plugins.ts`（文件后半） |
| `protocolRangeSchema`、`PROTOCOL_RANGE = { min: 2, max: 2 }`                                                                                                                                                                  | `packages/protocol/src/frames.ts`              |
| `PROTOCOL_FEATURES`（空表）                                                                                                                                                                                                   | `packages/protocol/src/features.ts`            |
| `defineExtensionPoint`、`ExtensionPointContract`、`EntryOf`、`RuntimeOf`、`ExtensionItem`、`ExtensionPointReader`                                                                                                             | `packages/sdk/src/extensions.ts`               |
| `SecretsApi`、`SecretRef`、`SecretListing`                                                                                                                                                                                    | `packages/sdk/src/secrets.ts`                  |
| `CapabilityReport`                                                                                                                                                                                                            | `packages/sdk/src/capability.ts`               |
| `PLUGIN_API_LEVELS = { host: 2, page: 2 }`                                                                                                                                                                                    | `packages/sdk/src/plugin-api.ts`               |

### 冻结、由后面的需求落代码的

落代码时跟这里不一样，先报协调的一方。

**1. 内核服务 `openatelier.shell/plugins`（K9 落，写进 `packages/protocol/src/plugins.ts`，同一次改动删掉旧的 `pluginsContract`）**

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
        alsoTrashData: z.boolean().optional(),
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

**4. 两侧门面和 `ProvidedService`（K6 落，写进 sdk；同一次改动删掉 `remote.ts` 的 `ProvidedService` 和 `ctx.remote`）**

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

**5. ctx 的新形状（K5 落 `app.pluginApi`；K6 落 `services`、`extensions`；K14 落 `secrets`、删 `paths.secrets`）**

```ts
interface PluginContext {
  // 两侧共有
  readonly self: PluginSelf;
  readonly app: {
    version: string;
    channel: ReleaseChannel;
    pluginApi: PluginApiRange;
    keyboardPlatform: KeyboardPlatform;
  };
  readonly services: {
    use<C extends ServiceContract>(name: string): PageServiceFacade<C> | LocalServiceFacade<C>; // 不在 requires 里就抛「没有声明」
    provide<C extends ServiceContract>(
      contract: C,
      impl: ImplOf<C>,
      options?: { capability?: CapabilityReport },
    ): ProvidedService;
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
  readonly components: ComponentRegistration; // 只在前端部分
  readonly cardTypes: CardTypeRegistration; // 只在前端部分
}
interface HostPluginContext extends PluginContext {
  readonly secrets: SecretsApi;
  readonly paths: { readonly privateWorkspaces: string };
}
```

**6. `installed.json` 和状态机（K4 落，写进 `packages/host-core/src/plugins/store/installed-record.ts`）**

这份没落代码：放进 host-core 又没人用，knip 报「没人用的文件」；插件仓和状态机都是 K4 写，它就是第一个用的。

```ts
/**
 * 插件仓的 `installed.json`（需求 0238，设计第 10.6 节）：每个插件装着哪一版、上一版、是不是试用中、停没停用。
 * 状态机 `nextInstalled(state, event) → { state, effects }` 是纯函数，由 K4 写在这个文件里；副作用当成数据回给插件仓去做。
 * 格式号 1，对不上就当没有（不做兼容）。
 */
export const INSTALLED_FORMAT = 1;

/** 装着的一版：名字、图标、确认过的能力指纹记在每个版本上，退回时跟着版本走。 */
export const installedVersionSchema = z.object({
  version: z.string(),
  fingerprint: z.string(),
  /** 这一版转正过。 */
  isProven: z.boolean(),
  name: displayTextSchema,
  icon: z.string().optional(),
  /** 装这一版时你确认过的能力指纹。 */
  confirmedCapabilities: z.string(),
});

const problemRecordSchema = z.object({
  code: z.string().min(1),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  at: z.string(),
});

/** 装着的一个插件。仓库插件不进 installed.json，所以来源没有 `repo`。 */
export const installedPluginSchema = z.object({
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
  problem: problemRecordSchema.optional(),
  /** 系统插件自动换回过。 */
  fallback: z
    .object({
      bad: z.string(),
      now: z.enum(['previous', 'none']),
      problem: problemRecordSchema.omit({ params: true }),
    })
    .optional(),
});

/** 卸载过的插件：市场里显示「以前装过」用；个人插件的名字、图标只能从这里来。 */
export const uninstalledPluginSchema = z.object({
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
      readonly alsoTrashData: boolean;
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
  | { readonly type: 'cancel-operations'; readonly id: PluginId }
  | { readonly type: 'notice'; readonly notice: PluginNotice };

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

/** 密钥文件的格式。 */
export const secretFileSchema = z.object({
  format: z.literal(SECRET_FILE_FORMAT),
  secrets: z.record(z.string(), z.object({ value: z.string(), updatedAt: z.string() })),
});
```

**8. 函数签名**

| 函数                                                                                                                                                                                                                                                                                  | 落在                                                       | 由谁                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------- |
| `nextInstalled(state: InstalledState, event: StoreEvent): { state: InstalledState; effects: StoreEffect[] }`                                                                                                                                                                          | `packages/host-core/src/plugins/store/installed-record.ts` | K4                                                       |
| `negotiateProtocol(client: unknown, host: ProtocolRange): { protocol: number } \| { rejected: ProtocolRange }`：不是 `{ min, max }` 的形状（协议 1 的客户端发来的数字）或者交集为空都拒，否则取交集里最高的                                                                           | `packages/protocol/src/frames.ts`                          | K15                                                      |
| `hasFeature(welcome: Welcome, name: keyof typeof PROTOCOL_FEATURES): boolean`，每个功能只在一处调                                                                                                                                                                                     | `packages/protocol/src/features.ts`                        | K15                                                      |
| `unpackPluginPackage(zip: string, stagingRoot: string): Promise<Unpacked \| Rejected>`：拒绝对路径、`..`、符号链接、重名、目录项以外的特殊文件                                                                                                                                        | `@openatelier/host-core/plugin-package`                    | K2                                                       |
| `verifyPluginPackage(dir: string, expectation: { publicKey: string \| null; entry?: PluginEntry; host: { pluginApi: { host: number; page: number }; installed: InstalledState } }): VerifyResult`：五关（sha256、签名、每个文件和多余文件、跟条目一致和系统插件身份、接口级别和依赖） | 同上                                                       | K2（用到 `InstalledState` 的依赖那一关等 K4 合进来再接） |
| `pluginFilesBase(hostId: HostId, context: PageContext): URL \| undefined`：提供页面的那台 host 回 `new URL('/plugins/', location.origin)`，别的 host 回 undefined；id、版本号各自 `encodeURIComponent`                                                                                | `packages/client-core/src/plugins/plugin-files-base.ts`    | K3                                                       |

### 旧东西由谁删

每一行由接手的那份需求在**同一次改动里**换掉并删干净；审核员按这张表核，合回 `alpha` 前全部打勾、grep 不到旧名字。

| 旧东西                                                                                                                                                                                                                                                                                                           | 在哪                                          | 换成                                                                                                                                                        | 由谁删                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 清单第 1 版：`PLUGIN_MANIFEST_FORMAT`、`PLUGIN_CATEGORIES`、`PluginCategory`、`MAX_PLUGIN_CATEGORIES`、`RESERVED_MANIFEST_FIELDS`、`RESERVED_PLUGIN_NAMESPACE`、`isReservedPluginId`、`manifestFieldsSchema`、`PluginManifest`、`MANIFEST_UPGRADES` 里第 1 版那一步、`CONTRIBUTION_KINDS` 和跟它一起的贡献种类表 | `packages/sdk/src/plugin-manifest.ts`         | protocol 的 `sourceManifestSchema`、`SOURCE_MANIFEST_FORMAT`、`MARKET_CATEGORIES`、`MAX_MARKET_CATEGORIES`、`RESERVED_SOURCE_FIELDS`、`RESERVED_PLUGIN_IDS` | K2                             |
| 插件角色 `PLUGIN_ROLES`、`PluginRole`、`isPluginRole`                                                                                                                                                                                                                                                            | `packages/sdk/src/plugin-api.ts`              | `PLUGIN_KINDS`、`PluginKind`                                                                                                                                | K3                             |
| `PLUGIN_API_LEVEL` 和 `AppInfo.api`                                                                                                                                                                                                                                                                              | `packages/sdk/src/plugin-api.ts`              | `PLUGIN_API_LEVELS`、`app.pluginApi`（`PluginApiRange`）                                                                                                    | K3 删级别常量，K5 换 `AppInfo` |
| `pluginApiSchema`、`PluginApiLevels`（`{ level, min }`）                                                                                                                                                                                                                                                         | `packages/protocol/src/plugins.ts`            | `pluginApiRangeSchema`、`PluginApiRange`（`{ level, minLevel }`）                                                                                           | K15                            |
| 协议 1 的 `hello`、`welcome`、`hello.rejected` 和 `PROTOCOL_VERSION`                                                                                                                                                                                                                                             | `packages/protocol/src/frames.ts`             | 「设计」第 2 条、`PROTOCOL_RANGE`                                                                                                                           | K15                            |
| `serviceStatusSchema`、`serviceStatusesSchema`、`ServiceStatus`（`available`、`reason`）                                                                                                                                                                                                                         | `packages/protocol/src/frames.ts`             | 「设计」第 3 条                                                                                                                                             | K15                            |
| `pluginsContract`（服务名 `plugins`）、`installed` 话题、`pluginInfoSchema`、`PluginInfo`、`pluginChangesSchema`、`PluginChanges`、`installedListSchema`                                                                                                                                                         | `packages/protocol/src/plugins.ts`            | 「设计」第 1 条和同一文件后半的零件                                                                                                                         | K9                             |
| `ProvidedService`、`ctx.remote`                                                                                                                                                                                                                                                                                  | `packages/sdk/src/remote.ts`、`plugin-api.ts` | 「设计」第 4、5 条                                                                                                                                          | K6                             |
| ctx 的 `paths.secrets`                                                                                                                                                                                                                                                                                           | `packages/sdk/src/plugin-api.ts`              | `ctx.secrets`                                                                                                                                               | K14                            |

只改名字、没有并存的（内核服务改全名 `openatelier.shell/<名字>`、`welcome` 读法）不在这张表里，各自那份需求照方案改。

## 已定的默认

| 默认                                                                                                                                                                                                   | 理由                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| 只加新的、不换在用的旧的；同名的几样（`pluginsContract`、协议 2 的帧、`ServiceStatus`、`ProvidedService`）和 host-core 的两份只冻结在上面「设计」一节                                                  | 一换掉现有实现就编译不过，要写实现；同名的放不进同一个包的入口。维护者 2026-12-10 同意，条件是旧东西表、同一次改动删净、合回前全部打勾 |
| 源清单、产物清单的 schema 都放 protocol（方案原稿把源清单放 sdk、写 `sourceManifestSchema.extend`）                                                                                                    | sdk 依赖 protocol，protocol 引不到 sdk，扩不出来；两份都是线上数据。方案和代码架构设计已原处改。维护者同意                             |
| 跟 sdk 现有导出撞名的新东西换了名字：`SOURCE_MANIFEST_FORMAT`（不叫 `PLUGIN_MANIFEST_FORMAT`）、`MARKET_CATEGORIES`、`MAX_MARKET_CATEGORIES`、`RESERVED_SOURCE_FIELDS`、`PLUGIN_API_LEVELS`            | sdk 的入口把 protocol 整个转出去，同名时 sdk 自己的那个盖住 protocol 的，读的人分不清；新名字就是最终的名字，旧的由 K2、K3 删          |
| 总清单的插件条目放 `plugin-entry.ts`（方案写 `release-index.ts`）                                                                                                                                      | 它要用清单的 schema，清单又要用总清单的 `appChangeSchema`，放进任何一边都会互相引用                                                    |
| `pluginIdSchema` 从 `plugins.ts` 挪到 `ids.ts`，加 `PluginId` 类型                                                                                                                                     | 跟别的 id 放在一起；清单和 `plugins.ts` 都要用它，留在 `plugins.ts` 会互相引用                                                         |
| 布尔字段一律 `is` 开头：`isTrial`、`isEnabled`、`isInstallable`、`isProven`（设计稿写 `trial`、`enabled`、`proven`）                                                                                   | 仓库编程规范；`installed.json` 的 `trial` 是一个对象，不是布尔，不改                                                                   |
| 线上会长的集合收字符串：插件列表的 `state`、`activation`、`operation.kind`、`indexStatus.error.kind`，确认卡的 `trust`                                                                                 | 照现在 `plugins.ts` 的规矩「只追加」：客户端碰到不认识的值显示「未知」，不让整帧失败。种类 `kind` 只有三种、固定，用枚举               |
| 确认卡的信任说明 `trust` 传代码（`page-code`、`host-code`、`not-official`），文案由页面选                                                                                                              | 文案要按界面语言显示，host 不该拼句子                                                                                                  |
| 确认卡加 `operationId`、`offersTrashData`；`change` 加 `uninstall`；增量都是 `{ changed, removed }`                                                                                                    | 方案第 2.7 节：卸载也出确认卡、勾选在卡上；断线重连按 `operationId` 接上                                                               |
| 卡片种类条目照 sdk 的 `CardTypeDefinition`：`id`、`title`、`icon`、`color`、`defaultSize: { w, h }`、`component`；组件条目 `type`、`accepts`；命令 `id`、`title`、`keys`；主题 `id`、`title`、`tokens` | 方案只写了 `cardTypeSchema` 这些名字没写字段；按设计第 3.2 节的字段表和现有的定义写，字段名跟现有代码一致                              |
| 插件提示 `PluginNotice` 是 `{ id, pluginId, problem: { code, params?, at } }`                                                                                                                          | 方案只写了名字；`dismissNotice(noticeId)` 要一个 id，内容跟 `installed.json` 的 `problem` 同一个形状                                   |
| `PLUGIN_ORIGINS` 含 `repo`，`installed.json` 的来源不含                                                                                                                                                | 设计第 14.4 节：仓库插件不进 `installed.json`，但插件列表里要标出来                                                                    |
| 现有 12 处 `defineService` 都写 `version: '1.0'`，版本必填                                                                                                                                             | 设计第 5.2 节：每个契约带版本，三处核；不留「不写就当没有」                                                                            |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                           |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `packages/protocol/src/contract.test.ts`「服务名、扩展点名的短名用短横线写法（需求 0238）」；`packages/sdk/src/extensions.test.ts` |
| A2       | `packages/protocol/src/contract.test.ts`「契约的版本、只给谁用、亲手点（需求 0238）」；`pnpm typecheck` 过（12 处都补了）          |
| A3       | `packages/protocol/src/contract.test.ts`「契约的四档风险换成确认卡上的三档……」                                                     |
| A4       | `packages/protocol/src/plugin-manifest.test.ts`「源清单第 2 版（需求 0238）」「产物清单在源清单上加……」                            |
| A5       | `packages/protocol/src/plugin-manifest.test.ts`「总清单的插件条目逐条解析……」                                                      |
| A6       | `pnpm typecheck`；读代码，各包入口的导出                                                                                           |
| A7、A8   | 读文档；《插件机制实现方案》第 6.5 节                                                                                              |
| A9       | `pnpm check:quick`                                                                                                                 |

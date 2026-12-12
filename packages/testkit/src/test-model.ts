import {
  createClientRoot,
  createModelInstance,
  type ModelInstance,
  type PluginMarketService,
} from '@openatelier/client-core';
import type {
  agentsContract,
  AppInfo,
  Context,
  AppearanceService,
  ChatRendererRegistry,
  CommandSpecs,
  Clipboard,
  ConfigStore,
  FilePicker,
  fsContract,
  HostConnections,
  ModelDefinition,
  OpenService,
  OverlayService,
  ServiceProxy,
  SharedConversations,
  ShortcutCatalog,
  StateStore,
  ThemeRegistry,
  workspacesContract,
} from '@openatelier/sdk';

/** 测模型时替它提供的服务：模型在 `create` 里拿到的 `ctx` 上就有它们。没给的就没有，模型用到时照常报错。 */
export interface TestServices {
  /** 假的打开服务：测「点了会打开什么」时用它记下请求、交回想要的结果。 */
  readonly open?: OpenService;
  /** 假的到各台 host 的连接：测连接状态、本机 host 怎么显示时用。 */
  readonly hosts?: HostConnections;
  /** 假的对话服务代理：测改名、归档这类直接调后台的命令时用。 */
  readonly agents?: ServiceProxy<typeof agentsContract>;
  /** 假的目录服务代理：测加目录、列目录时用。 */
  readonly workspaces?: ServiceProxy<typeof workspacesContract>;
  /** 假的共享对话数据：测列表、草稿、发消息时用。 */
  readonly conversations?: SharedConversations;
  /** 假的文件服务代理：测选目录、选文件时用，见 `createFakeFileService`。 */
  readonly fs?: ServiceProxy<typeof fsContract>;
  /** 假的弹层服务：测弹层自己的模型时用它记下 `resolve`、`cancel`。 */
  readonly overlays?: OverlayService;
  /** 假的文件选择器：测「点了会选哪个目录」时用它记下入参、交回想要的结果。 */
  readonly filePicker?: FilePicker;
  /** 假的快捷键清单：测列快捷键的模型时用。 */
  readonly shortcuts?: ShortcutCatalog;
  /** 内存里的配置：测读、改设置的模型时用 {@link createMemoryConfig} 建一份。 */
  readonly config?: ConfigStore;
  /** 内存里的插件状态：测记着东西的模型时用 {@link createMemoryState} 建一份。 */
  readonly state?: StateStore;
  /** 假剪贴板：用 createRecordingClipboard 核对模型拷贝的文字。 */
  readonly clipboard?: Clipboard;
  /** 渲染器登记表：模型要开渲染范围时给（用 {@link createTestChatRenderers} 建一份真的）。 */
  readonly chatRenderers?: ChatRendererRegistry;
  /** 主题登记表：测列主题的模型时用 {@link createTestAppearance} 建一份真的。 */
  readonly themes?: ThemeRegistry;
  /** 外观：测读外观的模型时用 {@link createTestAppearance} 建一份真的，跟它的 `themes` 一起给。 */
  readonly appearance?: AppearanceService;
  /** 软件的版本、通道和插件接口级别：测读 `ctx.app` 的模型时用。 */
  readonly app?: AppInfo;
  /** 假的本机 host 插件市场：测设置「插件」页签的模型时用（壳子自己的，插件的 ctx 上没有）。 */
  readonly pluginMarket?: Pick<PluginMarketService, 'current' | 'subscribe' | 'call'>;
}

/**
 * 在一个独立的根上下文里建一个模型实例，给插件作者测自己的模型用：调命令、读状态、暂停和恢复。
 * @throws（Promise 失败）参数不合 schema，或者模型的 `create` 抛错时
 */
export function createTestModel<State, Specs extends CommandSpecs>(
  definition: ModelDefinition<State, Specs>,
  params: unknown = {},
  services: TestServices = {},
): Promise<ModelInstance<State, Specs>> {
  const root = createClientRoot();
  provideTestServices(root, services);
  return createModelInstance({ parent: root, id: 'tab_test', definition, params });
}

/** 把给了的假服务放到根上：{@link TestServices} 的键就是 ctx 上的服务名。 */
export function provideTestServices(root: Context, services: TestServices): void {
  for (const [name, service] of Object.entries(services)) {
    if (service !== undefined) {
      root.provide(name, service);
    }
  }
}

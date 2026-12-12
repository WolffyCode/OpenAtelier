import { PluginTable } from '../plugins/plugin-table.ts';
import {
  defineComponent,
  defineModel,
  defineSettingsTab,
  z,
  type ComponentDefinition,
  type Context,
  type JsonValue,
  type OpenResult,
  type SettingsTabDefinition,
  type TabId,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { expect, vi } from 'vitest';
import type { ModelInstance } from '../models/model-instance.ts';
import { startWorkbench, type WorkbenchRuntime } from '../runtime/workbench-runtime.ts';
import { createMemoryPage, type MemoryPage } from '../storage/memory-platform.ts';
import { TEST_APP } from '../plugins/testing.ts';

// 只给 client-core 自己的设置测试用：几个能往右开的组件，和像插件那样登记页签的工具

/** 往右开一层的场景：哪个名字的。 */
export const LEVEL = 'openatelier.test/level';
/** 没有组件能接的场景。 */
export const NOWHERE = 'openatelier.test/nowhere';
/** 声明成画布上用的跳转的场景。 */
export const ON_CANVAS = 'openatelier.test/on-canvas';

const VIEW = { web: { platform: 'web' } } as const;
const openResult = z.custom<OpenResult>();

const openCommand = {
  input: z.object({ kind: z.string(), target: z.json() }),
  output: z.unknown(),
  describe: '打开一个东西',
  visibility: 'internal',
  risk: 'safe',
} as const;
const revealCommand = {
  input: z.object({ target: z.unknown(), hints: z.unknown() }),
  output: z.void(),
  describe: '打开到它时调',
  visibility: 'internal',
  risk: 'read',
} as const;

/** 测试组件做过什么：建过、收到过的 reveal、暂停、恢复、销毁，按先后。 */
export type Journal = string[];

/** 起始的列表：没有参数，点一项往右开一层。 */
export function listComponent(journal: Journal): ComponentDefinition {
  return defineComponent({
    model: defineModel({
      type: 'openatelier.test/list',
      params: z.object({}),
      commands: { open: openCommand, reveal: revealCommand },
      create(ctx: Context, _params: Record<string, never>) {
        return {
          state: {},
          commands: {
            open: (input) => ctx.open.request(input),
            reveal: ({ hints }) => void journal.push(`列表 reveal ${JSON.stringify(hints)}`),
          },
          activate: () => void journal.push('列表 恢复'),
          deactivate: () => void journal.push('列表 暂停'),
          dispose: () => void journal.push('列表 销毁'),
        };
      },
    }),
    views: VIEW,
    tab: { title: () => '列表', icon: () => 'layers', isDirty: () => false },
    opens: {
      [LEVEL]: { target: 'next', width: 'list' },
      [NOWHERE]: { target: 'next' },
      [ON_CANVAS]: { target: 'new' },
    },
  });
}

/** 一层：`{ name }`，能接着往右开下一层；名字是「坏的」时模型建不起来。 */
function levelComponent(journal: Journal): ComponentDefinition {
  return defineComponent({
    model: defineModel({
      type: 'openatelier.test/level-card',
      params: z.object({ name: z.string(), isOpen: z.boolean().default(false) }),
      commands: { open: openCommand, reveal: revealCommand },
      identity: (state: { name: string; isOpen: boolean }) => state,
      create(ctx: Context, params: { name: string; isOpen: boolean }) {
        if (params.name === '坏的') {
          throw new Error('建不起来');
        }
        return {
          state: params,
          commands: {
            open: (input) => ctx.open.request(input),
            reveal: ({ hints }) =>
              void journal.push(`${params.name} reveal ${JSON.stringify(hints)}`),
          },
          dispose: () => void journal.push(`${params.name} 销毁`),
        };
      },
    }),
    views: VIEW,
    tab: { title: (state) => state.name, icon: () => 'square', isDirty: () => false },
    accepts: [LEVEL, ON_CANVAS],
    opens: { [LEVEL]: { target: 'next' } },
  });
}

/** 什么都没有的一张卡：没有命令，也就没有 `reveal`。 */
const plainComponent = defineComponent({
  model: defineModel({
    type: 'openatelier.test/plain',
    params: z.object({}),
    commands: {},
    create(_ctx: Context, _params: Record<string, never>) {
      return { state: {}, commands: {} };
    },
  }),
  views: VIEW,
  tab: { title: () => '空的', icon: () => 'square', isDirty: () => false },
});

/** 一个设置页签，默认只摆一张列表。 */
export function settingsTab(
  id: string,
  overrides: Partial<Omit<SettingsTabDefinition, 'id'>> = {},
): SettingsTabDefinition {
  return defineSettingsTab({
    id,
    title: id,
    icon: 'gear',
    color: 'teal',
    columns: [{ width: 'detail', components: ['openatelier.test/list'] }],
    ...overrides,
  });
}

/** 像插件那样登记组件和设置页签；返回卸掉插件的函数。 */
export function installSettings(
  root: RootContext,
  plugin: {
    readonly name: string;
    readonly components?: readonly ComponentDefinition[];
    readonly tabs?: readonly SettingsTabDefinition[];
  },
): Promise<() => Promise<void>> {
  return new Promise((resolve) => {
    const fiber = root.plugin({
      name: plugin.name,
      inject: ['components', 'settingsTabs'],
      apply(ctx: Context) {
        plugin.components?.forEach((component) => ctx.components.register(component));
        plugin.tabs?.forEach((tab) => ctx.settingsTabs.register(tab));
        resolve(() => fiber.dispose());
      },
    });
  });
}

/** 起一个装好测试组件的工作台，连同它做过什么、记了哪些错误。 */
export async function startSettingsWorkbench(page: MemoryPage = createMemoryPage()) {
  const root = new RootContext();
  const errors: string[] = [];
  root.logger.exporter({
    export: (message) => {
      if (message.type === 'error') {
        errors.push(String(message.args[0]));
      }
    },
  });
  const runtime = await startWorkbench({
    pluginTable: new PluginTable(),
    root,
    firstCanvas: { name: '画布 1', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'alert' },
    platform: page.platform,
    app: TEST_APP,
  });
  const journal: Journal = [];
  const unloadComponents = await installSettings(root, {
    name: 'openatelier.test',
    components: [listComponent(journal), levelComponent(journal), plainComponent],
  });
  return { root, runtime, journal, errors, unloadComponents };
}

/** 现在这个页签开着的卡：每列里各是哪个组件、什么参数。 */
export function shownCards(runtime: WorkbenchRuntime): string[][] {
  return runtime.settings
    .getState()
    .columns.map((column) =>
      column.cards.map((card) => `${card.component.split('/')[1]} ${JSON.stringify(card.params)}`),
    );
}

/** 设置里第 `column` 列、第 `row` 张卡的模型，等它建好。 */
export async function settingsModelAt(
  runtime: WorkbenchRuntime,
  column: number,
  row = 0,
): Promise<ModelInstance> {
  const contentId = runtime.settings.getState().columns[column]?.cards[row]?.contentId;
  if (contentId === undefined) {
    throw new Error(`设置里第 ${column} 列没有第 ${row} 张卡`);
  }
  return readyModelOf(runtime, contentId);
}

async function readyModelOf(runtime: WorkbenchRuntime, contentId: TabId): Promise<ModelInstance> {
  await vi.waitFor(() => expect(runtime.componentHost.content(contentId)?.status).toBe('ready'));
  const content = runtime.componentHost.content(contentId);
  if (content?.status !== 'ready') {
    throw new Error(`${contentId} 的模型没建好`);
  }
  return content.model;
}

/** 从第 `column` 列那张卡里点开一个东西，跟用户点列表里的一项走同一条路。 */
export async function openFromColumn(
  runtime: WorkbenchRuntime,
  column: number,
  request: { readonly kind: string; readonly target: JsonValue },
): Promise<OpenResult> {
  const model = await settingsModelAt(runtime, column);
  return openResult.parse(await model.dispatch('open', request));
}

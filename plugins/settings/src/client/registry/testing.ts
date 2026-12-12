import {
  defineComponent,
  defineModel,
  defineSettingsTab,
  z,
  type ComponentDefinition,
  type ComponentMountInput,
  type Context,
  type JsonValue,
  type ModelInstance,
  type OpenResult,
  type SettingsTabDefinition,
  type TabId,
} from '@openatelier/sdk';
import { createTestModel } from '@openatelier/testkit';
import { SettingsPage, type SettingsComponents } from './settings-page.ts';
import { SettingsTabRegistry } from './settings-tab-registry.ts';

// 只给设置页、页签表的单测用：几个能往右开的组件，一个照组件定义真建模型的假组件宿主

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

/** 挂在假宿主上的一份内容：组件、建好的模型、露没露着、撤没撤。 */
interface TestContent {
  readonly component: ComponentDefinition | undefined;
  readonly ready: Promise<ModelInstance | undefined>;
  model: ModelInstance | undefined;
  isActive: boolean;
  isReleased: boolean;
}

// 建模型：组件没登记、建的时候抛错都当建不起来
async function readyModel(
  component: ComponentDefinition | undefined,
  input: ComponentMountInput,
): Promise<ModelInstance | undefined> {
  if (component === undefined) {
    return undefined;
  }
  try {
    return await createTestModel(component.model, input.params, { open: input.host.open });
  } catch {
    // 建不起来就是没有模型：跟内核的组件宿主一样回 undefined，错误由宿主那边记，这里的测试不看
    return undefined;
  }
}

/**
 * 假的组件宿主（需求 0269）：设置页只经组件宿主门面挂卡的内容。照组件定义真建模型（testkit 的 createTestModel，`ctx.open` 交回挂的
 * 一方），露没露着、撤掉照句柄转给模型。宿主自己的占位、重试、跟插件表走这些在内核的测试里。
 */
export function createTestComponents(definitions: readonly ComponentDefinition[]) {
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  const contents = new Map<TabId, TestContent>();
  const components: SettingsComponents = {
    mount: (input) => {
      if (contents.has(input.tabId)) {
        throw new Error(`${input.tabId} 已经挂着了`);
      }
      const component = byId.get(input.componentId);
      const content: TestContent = {
        component,
        ready: readyModel(component, input),
        model: undefined,
        isActive: false,
        isReleased: false,
      };
      contents.set(input.tabId, content);
      void content.ready.then((model) => {
        content.model = model;
        if (content.isReleased) {
          void model?.dispose();
        } else if (content.isActive) {
          model?.activate();
        }
      });
      return {
        setActive: (isActive) => {
          content.isActive = isActive;
          if (isActive) {
            content.model?.activate();
          } else {
            content.model?.deactivate();
          }
        },
        release: () => {
          content.isReleased = true;
          contents.delete(input.tabId);
          void content.model?.dispose();
        },
      };
    },
    whenReady: (tabId) => contents.get(tabId)?.ready ?? Promise.resolve(undefined),
    model: (tabId) => {
      const content = contents.get(tabId);
      if (content?.component === undefined || content.model === undefined) {
        return undefined;
      }
      return { component: content.component, model: content.model };
    },
    definition: (componentId) => byId.get(componentId),
    acceptorsOf: (kind) =>
      [...byId.values()]
        .filter((definition) => definition.accepts.includes(kind))
        .toSorted((first, second) => first.id.localeCompare(second.id)),
  };
  return { components, modelOf: (tabId: TabId) => contents.get(tabId)?.model };
}

/** 起一份设置页：页签表、假组件宿主（装好测试组件），连同组件做过什么、记了哪些错误。 */
export function startTestSettings() {
  const journal: Journal = [];
  const errors: string[] = [];
  const logError = (message: string): void => void errors.push(message);
  const tabs = new SettingsTabRegistry(logError);
  const host = createTestComponents([
    listComponent(journal),
    levelComponent(journal),
    plainComponent,
  ]);
  const page = new SettingsPage({ tabs, components: host.components, logError });
  return { page, tabs, host, journal, errors };
}

/** 现在这个页签开着的卡：每列里各是哪个组件、什么参数。 */
export function shownCards(page: SettingsPage): string[][] {
  return page
    .getState()
    .columns.map((column) =>
      column.cards.map((card) => `${card.component.split('/')[1]} ${JSON.stringify(card.params)}`),
    );
}

/** {@link startTestSettings} 起好的那一份。 */
export type TestSettings = ReturnType<typeof startTestSettings>;

/** 设置里第 `column` 列、第 `row` 张卡的模型，等它建好。 */
export async function settingsModelAt(
  settings: TestSettings,
  column: number,
  row = 0,
): Promise<ModelInstance> {
  const contentId = settings.page.getState().columns[column]?.cards[row]?.contentId;
  if (contentId === undefined) {
    throw new Error(`设置里第 ${column} 列没有第 ${row} 张卡`);
  }
  await settings.host.components.whenReady(contentId);
  const model = settings.host.modelOf(contentId);
  if (model === undefined) {
    throw new Error(`${contentId} 的模型没建好`);
  }
  return model;
}

/** 从第 `column` 列那张卡里点开一个东西，跟用户点列表里的一项走同一条路。 */
export async function openFromColumn(
  settings: TestSettings,
  column: number,
  request: { readonly kind: string; readonly target: JsonValue },
): Promise<OpenResult> {
  const model = await settingsModelAt(settings, column);
  return openResult.parse(await model.dispatch('open', request));
}

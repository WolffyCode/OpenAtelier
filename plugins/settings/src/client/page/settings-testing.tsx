import {
  defineComponent,
  defineModel,
  defineSettingsTab,
  z,
  type Context,
  type ModelHandleOf,
  type SettingsTabDefinition,
} from '@openatelier/sdk';
import {
  startTestPage,
  type TestPage,
  type TestPageOptions,
  type TestPagePlugin,
} from '@openatelier/testkit/page';
import {
  SettingsList,
  SettingsListItem,
  SettingsPane,
  SettingsRow,
  SettingsTitle,
  TextInput,
  useIsOpenNext,
  useModelState,
  webView,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { page, type Locator } from 'vitest/browser';
import manifest from '../../../plugin.json' with { type: 'json' };
import { startSettings, type SystemTabsSource } from '../settings-plugin.ts';
import { systemTabsOf } from '../system-tabs.ts';
import type { SettingsRuntime } from './settings-runtime.ts';

// 只给设置插件自己的页面测试用：把设置插件装进测试页面（testkit/page）；设置页框架的测试另用一张有输入框的表单、一张能一直往右开的
// 列表、一张视图出错的卡，和几个页签

const LEVEL_KIND = 'openatelier.test/level';
const NOWHERE_KIND = 'openatelier.test/nowhere';
/** 每一层列出的几项。 */
const LEVEL_ITEMS = ['甲', '乙', '丙'] as const;
/** 点了没有组件能接的那一项。 */
export const NOWHERE_ITEM = '打不开的';
export const FORM_TITLE = '通用';
export const FORM_FIELD = '名字';
export const FORM_ROW = '最后一行';

const revealCommand = {
  input: z.object({ target: z.unknown(), hints: z.unknown() }),
  output: z.void(),
  describe: '打开到它时调',
  visibility: 'internal',
  risk: 'read',
} as const;

const formModel = defineModel({
  type: 'openatelier.test/form',
  params: z.object({}),
  commands: {
    reveal: revealCommand,
    clear: {
      input: z.object({}),
      output: z.void(),
      describe: '清空',
      visibility: 'internal',
      risk: 'safe',
    },
    write: {
      input: z.object({ text: z.string() }),
      output: z.void(),
      describe: '写字',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(_ctx: Context, _params: Record<string, never>) {
    return {
      state: { text: '', revealCount: 0 },
      commands: {
        reveal: (_input, { getState, setState }) =>
          setState({ ...getState(), revealCount: getState().revealCount + 1 }),
        clear: (_input, { getState, setState }) => setState({ ...getState(), text: '' }),
        write: ({ text }, { getState, setState }) => setState({ ...getState(), text }),
      },
    };
  },
});

function FormView(props: ViewProps<ModelHandleOf<typeof formModel>>): ReactNode {
  const { text, revealCount } = useModelState(props.model);
  return (
    <SettingsPane>
      <SettingsTitle title={FORM_TITLE} />
      <TextInput
        aria-label={FORM_FIELD}
        value={text}
        disabled={props.isReadOnly}
        onChange={(event) => void props.model.dispatch('write', { text: event.target.value })}
      />
      <SettingsRow title={FORM_ROW} revealCount={revealCount} />
    </SettingsPane>
  );
}

const form = defineComponent({
  model: formModel,
  views: { web: webView(FormView) },
  tab: { title: () => FORM_TITLE, icon: () => 'gear', isDirty: () => false },
  // 外壳的 ⌘W 是关页签；焦点在这张卡里时归它
  shortcuts: [{ id: 'clear', title: '清空', keys: ['Meta+W'], command: 'clear', input: {} }],
});

const levelModel = defineModel({
  type: 'openatelier.test/level-card',
  params: z.object({ path: z.array(z.string()).default([]) }),
  commands: {
    reveal: revealCommand,
    open: {
      input: z.object({ name: z.string() }),
      output: z.unknown(),
      describe: '往右开这一项',
      visibility: 'internal',
      risk: 'safe',
    },
    openNowhere: {
      input: z.object({}),
      output: z.unknown(),
      describe: '打开没有组件能接的东西',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  identity: (state: { path: string[] }) => state,
  create(ctx: Context, params: { path: string[] }) {
    return {
      state: params,
      commands: {
        reveal: () => undefined,
        open: ({ name }, { getState }) =>
          ctx.open.request({ kind: LEVEL_KIND, target: { path: [...getState().path, name] } }),
        openNowhere: () => ctx.open.request({ kind: NOWHERE_KIND, target: {} }),
      },
    };
  },
});

function levelTitle(path: readonly string[]): string {
  return path.length === 0 ? '层级' : path.join('');
}

function LevelView(props: ViewProps<ModelHandleOf<typeof levelModel>>): ReactNode {
  const { path } = useModelState(props.model);
  const isOpenNext = useIsOpenNext();
  return (
    <SettingsPane>
      <SettingsTitle title={levelTitle(path)} />
      <SettingsList>
        {LEVEL_ITEMS.map((name) => (
          <SettingsListItem
            key={name}
            title={name}
            isCurrent={isOpenNext(LEVEL_KIND, { path: [...path, name] })}
            onSelect={() => void props.model.dispatch('open', { name })}
          />
        ))}
        <SettingsListItem
          title={NOWHERE_ITEM}
          isCurrent={false}
          onSelect={() => void props.model.dispatch('openNowhere', {})}
        />
      </SettingsList>
    </SettingsPane>
  );
}

const level = defineComponent({
  model: levelModel,
  views: { web: webView(LevelView) },
  tab: { title: (state) => levelTitle(state.path), icon: () => 'layers', isDirty: () => false },
  accepts: [LEVEL_KIND],
  opens: { [LEVEL_KIND]: { target: 'next', width: 'detail' }, [NOWHERE_KIND]: { target: 'next' } },
});

/** 系统的两个页签：一张表单；一张能一直往右开的列表，点开就停在「甲」。 */
const SYSTEM_TABS: readonly SettingsTabDefinition[] = [
  defineSettingsTab({
    id: 'openatelier.settings/general',
    title: '通用',
    icon: 'gear',
    color: 'teal',
    columns: [{ width: 'form', components: [form.id] }],
    search: () => [{ title: FORM_ROW, path: [], hints: { row: 'last' } }],
  }),
  defineSettingsTab({
    id: 'openatelier.settings/levels',
    title: '层级',
    icon: 'layers',
    color: 'blue',
    columns: [{ width: 'list', components: [level.id] }],
    initialPath: () => [{ kind: LEVEL_KIND, target: { path: ['甲'] } }],
    search: () => [
      {
        title: '关页签',
        under: '外壳',
        detail: '⌘W',
        path: [
          { kind: LEVEL_KIND, target: { path: ['乙'] } },
          { kind: LEVEL_KIND, target: { path: ['乙', '丙'] } },
        ],
      },
    ],
  }),
];

const faultyModel = defineModel({
  type: 'openatelier.test/faulty-view',
  params: z.object({}),
  commands: {},
  create(_ctx: Context, _params: Record<string, never>) {
    return { state: {}, commands: {} };
  },
});

function FaultyView(_props: ViewProps<ModelHandleOf<typeof faultyModel>>): ReactNode {
  throw new Error('视图画不出来');
}

// 视图一画就出错的卡
const faulty = defineComponent({
  model: faultyModel,
  views: { web: webView(FaultyView) },
  tab: { title: () => '出错的视图', icon: () => 'bug', isDirty: () => false },
});

/** 再加的一个页签：左边一张表单，右边一列上下两张，上面那张的视图会出错。 */
export const layoutTab = defineSettingsTab({
  id: 'alice.board/settings-tab',
  title: { 'zh-CN': '需求看板', en: 'Board' },
  icon: 'clipboard',
  color: 'pink',
  columns: [
    { width: 'detail', components: [form.id] },
    { width: 'form', components: ['openatelier.test/faulty-view', level.id] },
  ],
});

// 跟壳子的测试窗口一样大（一屏 32 列 × 30 像素、16 行 × 40 像素，四周各半个缝）：设置面板的位置、卡的宽度都照它量
const TEST_WINDOW = { width: 972, height: 652 } as const;

/** 设置插件怎么起：系统页签从哪来、登记哪些组件（产物清单里的那几个，打包时记下来的）。 */
export interface SettingsSetup {
  readonly systemTabs: SystemTabsSource;
  readonly components: readonly string[];
}

/** 设置插件，照 `setup` 起；起好的那一份交给 `onStart`。 */
export function settingsPluginOf(
  setup: SettingsSetup,
  onStart: (settings: SettingsRuntime) => void = () => undefined,
): TestPagePlugin {
  return {
    id: manifest.id,
    kind: 'system',
    uiRole: 'settings',
    requires: manifest.requires,
    components: setup.components,
    module: {
      apply: (ctx) => {
        onStart(startSettings(ctx, setup.systemTabs));
      },
    },
  };
}

/** 起好的测试页面，和装在里面的设置。 */
export interface RenderedSettings {
  readonly testPage: TestPage;
  readonly settings: SettingsRuntime;
}

/** 画工作台的那几样（软件版本、系统语言、动画），照 testkit/page 的。 */
export type SettingsView = Omit<TestPageOptions, 'plugins' | 'config'>;

/** 把设置插件装进测试页面（真的工作台），照 `setup` 起；设置还没打开。 */
export async function renderSettingsWith(
  setup: SettingsSetup,
  view: SettingsView = {},
): Promise<RenderedSettings> {
  await page.viewport(TEST_WINDOW.width, TEST_WINDOW.height);
  let started: SettingsRuntime | undefined;
  const testPage = await startTestPage({
    ...view,
    plugins: [
      settingsPluginOf(setup, (settings) => {
        started = settings;
      }),
    ],
  });
  if (started === undefined) {
    throw new Error('设置插件没起来');
  }
  return { testPage, settings: started };
}

/** 正式的设置：四个系统页签，登记的组件跟打包时记下来的一样。 */
export const REAL_SETTINGS: SettingsSetup = {
  systemTabs: systemTabsOf,
  components: [
    'openatelier.settings/general',
    'openatelier.settings/appearance',
    'openatelier.settings/shortcut-owners',
    'openatelier.settings/shortcut-group',
    'openatelier.settings/plugins-list',
    'openatelier.settings/plugin-detail',
    'openatelier.settings/plugin-step',
    'openatelier.settings/plugin-log',
  ],
};

/** 装上设置插件，系统页签换成测试的两个（一张表单、一张能一直往右开的列表）；设置还没打开。 */
export function renderWithSettings(view: SettingsView = {}): Promise<RenderedSettings> {
  const testComponents = [form, level, faulty];
  return renderSettingsWith(
    {
      systemTabs: ({ components }) => {
        testComponents.forEach((component) => components.register(component));
        return SYSTEM_TABS.map((definition, order) => ({ definition, order }));
      },
      components: testComponents.map((component) => component.id),
    },
    view,
  );
}

/** 窄条最下面的设置按钮。 */
export const settingsButton = page.getByRole('button', { name: '设置', exact: true });
/** 设置那一页。 */
export const settingsRegion = page.getByRole('region', { name: '设置' });
/** 设置里的搜索框。 */
export const searchBox = page.getByRole('textbox', { name: '搜索设置' });

/** 左边第一张卡里的一个页签；搜索时名字后面跟着命中几项。 */
export function settingsTabButton(title: string): Locator {
  return page
    .getByRole('navigation', { name: '设置页签' })
    .getByRole('button', { name: new RegExp(`^${title}`) });
}

/** 设置里的一张卡，按它的标题找。 */
export function settingsCard(title: string): Locator {
  return settingsRegion.getByRole('group', { name: title, exact: true });
}

/** 现在开着的卡，从左到右、从上到下各叫什么。 */
export function settingsCardTitles(): (string | null)[] {
  return settingsRegion
    .getByRole('group')
    .elements()
    .map((card) => card.getAttribute('aria-label'));
}

import {
  defineComponent,
  defineModel,
  z,
  type Context,
  type ModelHandleOf,
} from '@openatelier/sdk';
import {
  startTestPage,
  type TestPage,
  type TestPageOptions,
  type TestPagePlugin,
} from '@openatelier/testkit/page';
import {
  SettingsDrillRow,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  TextInput,
  useModelState,
  webView,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { page, type Locator } from 'vitest/browser';
import manifest from '../../../plugin.json' with { type: 'json' };
import { startSettings, type SystemTabsSource } from '../settings-plugin.ts';
import type { OwnSettingsEntry } from '../registry/settings-definitions.ts';
import { systemTabsOf } from '../system-tabs.ts';
import type { SettingsRuntime } from './settings-runtime.ts';

// 只给设置插件自己的页面测试用：把设置插件装进测试页面（testkit/page）；设置框架的测试另用一张有输入框的表单、一张能一直往下开的
// 列表、一张视图出错的，和几页

const LEVEL_KIND = 'openatelier.test/level';
const NOWHERE_KIND = 'openatelier.test/nowhere';
/** 每一层列出的几项。 */
const LEVEL_ITEMS = ['甲', '乙', '丙'] as const;
/** 点了没有组件能接的那一项。 */
const NOWHERE_ITEM = '打不开的';
/** 「层级」每一层最后一个输入框：视图自己记着的字，不存进模型（需求 0299 测退回来还在）。 */
export const NOTE_FIELD = '备注';
const FORM_TITLE = '通用';
const FORM_FIELD = '名字';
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
      <SettingsSection title={FORM_TITLE}>
        <TextInput
          aria-label={FORM_FIELD}
          value={text}
          disabled={props.isReadOnly}
          onChange={(event) => void props.model.dispatch('write', { text: event.target.value })}
        />
        <SettingsRow title={FORM_ROW} revealCount={revealCount} />
      </SettingsSection>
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
      describe: '往下开这一项',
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
  return (
    <SettingsPane>
      <SettingsSection title={levelTitle(path)}>
        {LEVEL_ITEMS.map((name) => (
          <SettingsDrillRow
            key={name}
            title={name}
            onOpen={() => void props.model.dispatch('open', { name })}
          />
        ))}
        <SettingsDrillRow
          title={NOWHERE_ITEM}
          onOpen={() => void props.model.dispatch('openNowhere', {})}
        />
        <TextInput aria-label={NOTE_FIELD} />
      </SettingsSection>
    </SettingsPane>
  );
}

const level = defineComponent({
  model: levelModel,
  views: { web: webView(LevelView) },
  tab: { title: (state) => levelTitle(state.path), icon: () => 'layers', isDirty: () => false },
  accepts: [LEVEL_KIND],
  opens: { [LEVEL_KIND]: { target: 'next' }, [NOWHERE_KIND]: { target: 'next' } },
});

/** 测试的几页：「通用」（没有自己的内容，表单是它的一节）；「层级」（能一直往下开的列表）。 */
const TEST_ENTRIES: readonly OwnSettingsEntry[] = [
  {
    id: 'openatelier.settings/general',
    place: { kind: 'page', group: 'system' },
    order: 10,
    title: '通用',
    icon: 'gear',
  },
  {
    id: 'openatelier.settings/general-form',
    place: { kind: 'section', page: 'openatelier.settings/general' },
    order: 10,
    title: '通用',
    content: form.id,
    search: () => [{ title: FORM_ROW, path: [], hints: { row: 'last' } }],
  },
  {
    id: 'openatelier.settings/levels',
    place: { kind: 'page', group: 'system' },
    order: 20,
    title: '层级',
    icon: 'layers',
    content: level.id,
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
  },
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

/** 再加的一页（测登记、撤掉）：自己是一张表单，插着一节视图会出错的。 */
export const BOARD_ENTRIES: readonly OwnSettingsEntry[] = [
  {
    id: 'openatelier.settings/board',
    place: { kind: 'page', group: 'system' },
    order: 30,
    title: { 'zh-CN': '需求看板', en: 'Board' },
    icon: 'clipboard',
    content: form.id,
  },
  {
    id: 'openatelier.settings/board-faulty',
    place: { kind: 'section', page: 'openatelier.settings/board' },
    title: '出错的视图',
    content: 'openatelier.test/faulty-view',
  },
];

/**
 * 测左栏的几页（需求 0301）：「收着子页」没写 `hasSubpagesInNav`，子页只从它的第一层点进去；「列出子页」写了，子页也在左栏里；
 * 「主机的一页」让主机那组有页（一页都没有的组不画）。
 */
export const NAV_ENTRIES: readonly OwnSettingsEntry[] = [
  {
    id: 'openatelier.settings/folded',
    place: { kind: 'page', group: 'system' },
    order: 40,
    title: '收着子页',
    content: form.id,
  },
  {
    id: 'openatelier.settings/folded-sub',
    place: { kind: 'subpage', parent: 'openatelier.settings/folded' },
    title: '收着的子页',
    content: form.id,
  },
  {
    id: 'openatelier.settings/listed',
    place: { kind: 'page', group: 'system' },
    order: 50,
    title: '列出子页',
    hasSubpagesInNav: true,
    content: form.id,
  },
  {
    id: 'openatelier.settings/listed-sub',
    place: { kind: 'subpage', parent: 'openatelier.settings/listed' },
    title: '列出的子页',
    content: form.id,
  },
  {
    id: 'openatelier.settings/host-page',
    place: { kind: 'page', group: 'host' },
    title: '主机的一页',
    content: form.id,
  },
];

// 跟壳子的测试窗口一样大（一屏 32 列 × 30 像素、16 行 × 40 像素，四周各半个缝）：设置面板的位置、卡的宽度都照它量
const TEST_WINDOW = { width: 972, height: 652 } as const;

/** 设置插件怎么起：系统页签从哪来、登记哪些组件（产物清单里的那几个，打包时记下来的）。 */
export interface SettingsSetup {
  readonly systemTabs: SystemTabsSource;
  readonly components: readonly string[];
}

/** 设置插件，照 `setup` 起；起好的那一份交给 `onStart`。 */
function settingsPluginOf(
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

/** 正式的设置：系统的页签，登记的组件跟打包时记下来的一样。 */
export const REAL_SETTINGS: SettingsSetup = {
  systemTabs: systemTabsOf,
  components: [
    'openatelier.settings/general',
    'openatelier.settings/appearance',
    'openatelier.settings/fonts',
    'openatelier.settings/font-choice',
    'openatelier.settings/shortcuts',
    'openatelier.settings/about',
    'openatelier.settings/about-confirm',
    'openatelier.settings/host-overview',
    'openatelier.settings/plugins-list',
    'openatelier.settings/plugin-detail',
    'openatelier.settings/plugin-step',
    'openatelier.settings/plugin-log',
  ],
};

/** 装上设置插件，系统组换成测试的两页（一张表单、一张能一直往下开的列表）；设置还没打开。 */
export function renderWithSettings(view: SettingsView = {}): Promise<RenderedSettings> {
  const testComponents = [form, level, faulty];
  return renderSettingsWith(
    {
      systemTabs: ({ components }) => {
        testComponents.forEach((component) => components.register(component));
        return TEST_ENTRIES;
      },
      components: testComponents.map((component) => component.id),
    },
    view,
  );
}

/** 窄条最下面的设置按钮。 */
export const settingsButton = page.getByRole('button', { name: '设置', exact: true });
/** 设置那一页。 */
export const settingsRegion = page.getByRole('region', { name: '设置', exact: true });
/** 设置里的搜索框。 */
export const searchBox = page.getByRole('textbox', { name: '搜索设置' });

/** 左栏树里的一项（页、子页）；搜索时名字后面跟着命中几项。 */
export function settingsNavItem(title: string): Locator {
  return page
    .getByRole('navigation', { name: '设置的目录' })
    .getByRole('button', { name: new RegExp(`^${title}`) });
}

/** 露着的那一层，按它的名字找（上面几层挂着、藏起来，读屏看不到）。 */
export function settingsLayer(title: string): Locator {
  return settingsRegion.getByRole('group', { name: title, exact: true });
}

/** 目录条。 */
export const breadcrumb = page.getByRole('navigation', { name: '在设置里的位置' });

/** 目录条上当前这节的字。 */
export function currentCrumb(): string | null {
  return breadcrumb.element().querySelector('[aria-current="location"]')?.textContent ?? null;
}

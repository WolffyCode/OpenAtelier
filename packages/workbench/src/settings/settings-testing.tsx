import {
  createTestLocalHost,
  startWorkbench,
  testHostReport,
  testManifestOf,
  type TestLocalHost,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import {
  defineComponent,
  defineModel,
  defineSettingsTab,
  z,
  type Context,
  type ModelHandleOf,
  type PluginRole,
  type SettingsTabDefinition,
} from '@openatelier/sdk';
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
import { registerTestCards } from '../test-cards.tsx';
import { renderWorkbench, testNote, testWorkbenchOptions } from '../testing.tsx';

// 只给设置页的组件测试用：一张有输入框的表单、一张能一直往右开的列表，和几个页签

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
  tab: { title: () => FORM_TITLE, icon: () => 'settings', isDirty: () => false },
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
    icon: 'settings',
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

/** 插件的一个页签：左边一张表单，右边一列上下两张，上面那张的视图会出错。 */
export const layoutTab = defineSettingsTab({
  id: 'alice.board/settings-tab',
  title: { 'zh-CN': '需求看板', en: 'Board' },
  icon: 'kanban',
  color: 'pink',
  columns: [
    { width: 'detail', components: [form.id] },
    { width: 'form', components: ['openatelier.test/faulty-view', level.id] },
  ],
});

/**
 * 经加载器装一个只登记设置页签的插件，角色照出厂清单的写法给（需求 0106）；返回停用它的函数：让假本机 host 报它停用，
 * 页面把它的前端半停掉（需求 0111）。
 */
async function installTabs(
  workbench: { readonly runtime: WorkbenchRuntime; readonly host: TestLocalHost },
  plugin: { readonly id: string; readonly role: PluginRole },
  tabs: readonly SettingsTabDefinition[],
): Promise<() => Promise<void>> {
  const { runtime, host } = workbench;
  const module = {
    inject: ['settingsTabs'],
    apply: (ctx: Context) => tabs.forEach((tab) => ctx.settingsTabs.register(tab)),
  };
  await runtime.installedPlugins.install([
    { ...plugin, manifest: testManifestOf(plugin.id), load: () => Promise.resolve(module) },
  ]);
  return async () => {
    host.report([testHostReport(plugin.id, 'disabled', plugin.role)]);
    await runtime.installedPlugins.whenReconciled();
  };
}

/** 渲染一个装好两个系统页签的工作台，设置还没打开。 */
export async function renderWithSettings(): Promise<{
  readonly runtime: WorkbenchRuntime;
  readonly container: HTMLElement;
  /** 装上一个插件，它登记这个设置页签；返回卸掉它的函数。 */
  readonly installPluginTab: (tab: SettingsTabDefinition) => Promise<() => Promise<void>>;
}> {
  const options = testWorkbenchOptions();
  // ctx.hosts 要在工作台之前就位，加载器才跟着本机 host 走
  const host = createTestLocalHost({ root: options.root });
  const runtime = await startWorkbench(options);
  runtime.components.register(testNote.component);
  runtime.cardTypes.register(testNote.cardType);
  registerTestCards(runtime);
  runtime.components.register(form);
  runtime.components.register(level);
  const workbench = { runtime, host };
  await installTabs(workbench, { id: 'openatelier.settings', role: 'system' }, SYSTEM_TABS);
  const { container } = await renderWorkbench({ runtime });
  return {
    runtime,
    container,
    installPluginTab: (tab) =>
      installTabs(workbench, { id: 'alice.board', role: 'third-party' }, [tab]),
  };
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

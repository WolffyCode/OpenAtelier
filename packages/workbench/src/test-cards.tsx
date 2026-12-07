import type { WorkbenchRuntime } from '@openatelier/client-core';
import {
  defineCardType,
  defineComponent,
  defineModel,
  z,
  type Context,
  type ModelHandleOf,
} from '@openatelier/sdk';
import { useModelState, webView, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';

// 只给 workbench 自己的测试用：计数器（菜单、快捷键）和几种会出错的卡片

const EMPTY_INPUT = z.object({});
const NO_OUTPUT = z.void();

function counterCommand(describe: string) {
  return {
    input: EMPTY_INPUT,
    output: NO_OUTPUT,
    describe,
    visibility: 'internal',
    risk: 'safe',
  } as const;
}

const counterModel = defineModel({
  type: 'openatelier.test/counter',
  params: EMPTY_INPUT,
  commands: {
    increment: counterCommand('加一'),
    decrement: counterCommand('减一'),
    reset: counterCommand('清零'),
  },
  create(_ctx: Context, _params: Record<string, never>) {
    return {
      state: { count: 0 },
      commands: {
        increment: (_input, { getState, setState }) => setState({ count: getState().count + 1 }),
        decrement: (_input, { getState, setState }) => setState({ count: getState().count - 1 }),
        reset: (_input, { setState }) => setState({ count: 0 }),
      },
    };
  },
});

/** 计数器视图上给读屏的名字，测试按它找。 */
export const COUNTER_LABEL = '计数';
/** 计数器视图里那个备注输入框的名字：在里面打 `+`、`-` 不该触发快捷键。 */
export const COUNTER_NOTE_LABEL = '备注';

function CounterView(props: ViewProps<ModelHandleOf<typeof counterModel>>): ReactNode {
  const state = useModelState(props.model);
  return (
    <>
      <span
        aria-label={COUNTER_LABEL}
        data-focused={props.isFocused}
        data-cols={props.size.cols}
        data-rows={props.size.rows}
      >
        {state.count}
      </span>
      <input aria-label={COUNTER_NOTE_LABEL} />
    </>
  );
}

/**
 * 计数器：页签菜单里有「加一」（写着键）、计数大于零才有的「减一」、自成一组又标红、计数不是零才能点的「清零」；
 * 卡片有焦点时按 `+`、`-` 加减，按 Ctrl+0、⌘W 清零。
 */
export const testCounter = {
  component: defineComponent({
    model: counterModel,
    views: { web: webView(CounterView) },
    tab: {
      title: (state) => `计数 ${state.count}`,
      icon: () => 'calculator',
      isDirty: () => false,
    },
    menus: [
      { id: 'increment', title: '加一', command: 'increment', input: {}, shortcut: 'increment' },
      {
        id: 'decrement',
        title: '减一',
        command: 'decrement',
        input: {},
        when: (state) => state.count > 0,
      },
      {
        id: 'reset',
        title: { 'zh-CN': '清零', en: 'Reset' },
        command: 'reset',
        input: {},
        group: 'reset',
        isEnabled: (state) => state.count !== 0,
        shortcut: 'reset',
        isDanger: true,
      },
    ],
    shortcuts: [
      { id: 'increment', title: '加一', keys: ['+'], command: 'increment', input: {} },
      { id: 'decrement', title: '减一', keys: ['-'], command: 'decrement', input: {} },
      { id: 'reset', title: '清零', keys: ['Ctrl+0'], command: 'reset', input: {} },
      // 外壳的 ⌘W 是关页签；计数器有焦点时归它（里层优先，需求 0045）
      { id: 'resetOverShell', title: '清零', keys: ['Meta+W'], command: 'reset', input: {} },
    ],
  }),
  cardType: defineCardType({
    id: 'openatelier.test/counter',
    title: { 'zh-CN': '计数器', en: 'Counter' },
    icon: 'calculator',
    color: 'blue',
    defaultSize: { w: 6, h: 4 },
    component: 'openatelier.test/counter',
  }),
};

const faultyViewModel = defineModel({
  type: 'openatelier.test/faulty-view',
  params: EMPTY_INPUT,
  commands: { repair: counterCommand('修好视图') },
  create(_ctx: Context, _params: Record<string, never>) {
    return {
      state: { isBroken: true },
      commands: { repair: (_input, { setState }) => setState({ isBroken: false }) },
    };
  },
});

/** 修好之后的出错卡视图上显示的字。 */
export const REPAIRED_TEXT = '视图好了';

function FaultyView(props: ViewProps<ModelHandleOf<typeof faultyViewModel>>): ReactNode {
  const state = useModelState(props.model);
  if (state.isBroken) {
    throw new Error('视图画不出来');
  }
  return <p>{REPAIRED_TEXT}</p>;
}

/** 视图渲染出错的卡；调 `repair` 之后再「重试」就能画出来。 */
export const testFaultyView = {
  component: defineComponent({
    model: faultyViewModel,
    views: { web: webView(FaultyView) },
    tab: { title: () => '出错的视图', icon: () => 'bug', isDirty: () => false },
  }),
  cardType: defineCardType({
    id: 'openatelier.test/faulty-view',
    title: '出错的视图',
    icon: 'bug',
    color: 'red',
    defaultSize: { w: 6, h: 4 },
    component: 'openatelier.test/faulty-view',
  }),
};

const faultyTabModel = defineModel({
  type: 'openatelier.test/faulty-tab',
  params: EMPTY_INPUT,
  commands: {},
  create(_ctx: Context, _params: Record<string, never>) {
    return { state: {}, commands: {} };
  },
});

function throwFromTabInfo(): never {
  throw new Error('页签信息算不出来');
}

/** 页签的标题、图标、有没有未保存改动都算不出来的卡。 */
export const testFaultyTab = {
  component: defineComponent({
    model: faultyTabModel,
    views: { web: webView(() => null) },
    tab: { title: throwFromTabInfo, icon: throwFromTabInfo, isDirty: throwFromTabInfo },
  }),
  cardType: defineCardType({
    id: 'openatelier.test/faulty-tab',
    title: { 'zh-CN': '算不出标题', en: 'No title' },
    icon: 'flask-conical',
    color: 'purple',
    defaultSize: { w: 6, h: 4 },
    component: 'openatelier.test/faulty-tab',
  }),
};

/** 控制「建不起来的卡」这一刻建模型会不会出错。 */
export const faultyCreateSwitch = { isFailing: true };

const faultyCreateModel = defineModel({
  type: 'openatelier.test/faulty-create',
  params: EMPTY_INPUT,
  commands: {},
  create(_ctx: Context, _params: Record<string, never>) {
    if (faultyCreateSwitch.isFailing) {
      throw new Error('模型建不起来');
    }
    return { state: {}, commands: {} };
  },
});

/** 建模型出错的卡；把 {@link faultyCreateSwitch} 关掉后「重试」就能建起来。 */
export const testFaultyCreate = {
  component: defineComponent({
    model: faultyCreateModel,
    views: { web: webView(() => <p>{REPAIRED_TEXT}</p>) },
    tab: { title: () => '建不起来', icon: () => 'bug', isDirty: () => false },
  }),
  cardType: defineCardType({
    id: 'openatelier.test/faulty-create',
    title: '建不起来',
    icon: 'bug',
    color: 'orange',
    defaultSize: { w: 6, h: 4 },
    component: 'openatelier.test/faulty-create',
  }),
};

/** 把上面这些卡片都登记到运行时上。 */
export function registerTestCards(runtime: WorkbenchRuntime): void {
  for (const card of [testCounter, testFaultyView, testFaultyTab, testFaultyCreate]) {
    runtime.components.register(card.component);
    runtime.cardTypes.register(card.cardType);
  }
}

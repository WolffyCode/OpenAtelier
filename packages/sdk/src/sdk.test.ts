import { describe, expect, test } from 'vitest';
import {
  AGENT_SCENE,
  assertTypeId,
  CARD_COLORS,
  defineCardType,
  defineComponent,
  defineMessages,
  defineModel,
  formatMessage,
  localeFromLanguageTag,
  resolveText,
  z,
  type Context,
  type OpensDeclaration,
} from './index.ts';

const counter = defineModel({
  type: 'openatelier.test/counter',
  params: z.object({}),
  commands: {
    reset: {
      input: z.object({}),
      output: z.void(),
      describe: '清零',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(_ctx: Context, _params: Record<string, never>) {
    return { state: { count: 0 }, commands: { reset: () => undefined } };
  },
});
const view = { platform: 'web' } as const;
const tab = { title: () => '计数器', icon: () => 'calculator', isDirty: () => false };

describe('界面文案', () => {
  const text = defineMessages({ 'zh-CN': { hello: '你好' }, en: { hello: 'Hello' } });

  test('ref 取到两种语言的文字，pick 取到一种语言的整份', () => {
    expect(text.ref('hello')).toEqual({ 'zh-CN': '你好', en: 'Hello' });
    expect(text.pick('en').hello).toBe('Hello');
  });

  test('字符串原样显示，待翻译的文字按语言取', () => {
    expect(resolveText('用户写的', 'en')).toBe('用户写的');
    expect(resolveText(text.ref('hello'), 'zh-CN')).toBe('你好');
  });

  test('两种语言的键不一样时报错', () => {
    // @ts-expect-error 英文少了一个键
    expect(() => defineMessages({ 'zh-CN': { a: '甲', b: '乙' }, en: { a: 'A' } })).toThrow(
      '键不一样',
    );
  });

  test('占位符换成对应的值，没给值的原样留着', () => {
    expect(formatMessage('画布 {n}', { n: 2 })).toBe('画布 2');
    expect(formatMessage('{name} 有 {count} 张卡', { name: '调试' })).toBe('调试 有 {count} 张卡');
  });

  test('浏览器语言以 zh 开头用中文，其余用英文', () => {
    expect(localeFromLanguageTag('zh-TW')).toBe('zh-CN');
    expect(localeFromLanguageTag('ZH')).toBe('zh-CN');
    expect(localeFromLanguageTag('en-US')).toBe('en');
    expect(localeFromLanguageTag('ja')).toBe('en');
  });
});

describe('类型 id', () => {
  test('<作者>.<插件名>/<名字> 的写法能过，别的写法报错并说明用在哪', () => {
    expect(() => assertTypeId('alice.req-board/note', '组件')).not.toThrow();
    expect(() => assertTypeId('alice.req-board/kanban-2', '组件')).not.toThrow();
    expect(() => assertTypeId('Note', '组件')).toThrow('组件的 id「Note」');
    expect(() => assertTypeId('openatelier/note', '组件')).toThrow('组件的 id「openatelier/note」');
    expect(() => assertTypeId('alice.req-board/Note', '组件')).toThrow(
      '组件的 id「alice.req-board/Note」',
    );
  });

  test('defineModel 检查模型类型 id', () => {
    expect(() =>
      defineModel({
        type: 'bad',
        params: z.object({}),
        commands: {},
        create: () => ({ state: {}, commands: {} }),
      }),
    ).toThrow('模型的 id');
  });
});

describe('组件', () => {
  test('想要的大小跟卡片类型一条规矩；不写就没有', () => {
    const spec = { model: counter, views: { web: view }, tab };
    expect(defineComponent(spec).defaultSize).toBeUndefined();
    const defaultSize = { w: 14, h: 16 };
    expect(defineComponent({ ...spec, defaultSize }).defaultSize).toEqual(defaultSize);
    expect(() => defineComponent({ ...spec, defaultSize: { w: 14, h: 17 } })).toThrow(
      'defaultSize',
    );
  });

  test('组件 id 就是模型类型；菜单和快捷键默认是空的', () => {
    const component = defineComponent({ model: counter, views: { web: view }, tab });
    expect(component.id).toBe('openatelier.test/counter');
    expect(component.menus).toEqual([]);
    expect(component.shortcuts).toEqual([]);
  });

  test('菜单或快捷键指向不存在的命令时报错', () => {
    expect(() =>
      defineComponent({
        model: counter,
        views: { web: view },
        tab,
        // @ts-expect-error 故意指向不存在的命令
        menus: [{ id: 'x', title: '某项', command: 'missing', input: {} }],
      }),
    ).toThrow('不存在的命令 missing');
  });

  test('菜单项能分组、按状态列不列和能不能点、写快捷键、标红（需求 0075）', () => {
    const component = defineComponent({
      model: counter,
      views: { web: view },
      tab,
      shortcuts: [{ id: 'reset', title: '清零', keys: ['Ctrl+0'], command: 'reset', input: {} }],
      menus: [
        {
          id: 'reset',
          title: '清零',
          command: 'reset',
          input: {},
          group: 'edit',
          when: (state) => state.count > 0,
          isEnabled: (state) => state.count < 100,
          shortcut: 'reset',
          isDanger: true,
        },
      ],
    });
    const [reset] = component.menus;
    expect(reset?.when?.({ count: 0 })).toBe(false);
    expect(reset?.isEnabled?.({ count: 1 })).toBe(true);
    expect(reset?.shortcut).toBe('reset');
  });

  test('菜单项的 shortcut 指向这个组件没声明的快捷键时报错', () => {
    expect(() =>
      defineComponent({
        model: counter,
        views: { web: view },
        tab,
        menus: [{ id: 'reset', title: '清零', command: 'reset', input: {}, shortcut: 'missing' }],
      }),
    ).toThrow('没声明的快捷键 missing');
  });

  test('菜单项 id 重复、快捷键 id 重复时报错', () => {
    const reset = { command: 'reset', input: {} } as const;
    expect(() =>
      defineComponent({
        model: counter,
        views: { web: view },
        tab,
        menus: [
          { id: 'a', title: '甲', ...reset },
          { id: 'a', title: '乙', ...reset },
        ],
      }),
    ).toThrow('菜单项 id重复了：a');
    expect(() =>
      defineComponent({
        model: counter,
        views: { web: view },
        tab,
        shortcuts: [
          { id: 'reset', title: '清零', keys: ['Ctrl+0'], ...reset },
          { id: 'reset', title: '清零', keys: ['Ctrl+9'], ...reset },
        ],
      }),
    ).toThrow('快捷键 id重复了：reset');
  });

  test('快捷键写法不同、在某个系统上其实是同一个键时也算重复；写法不对时报错（需求 0025、0045）', () => {
    const reset = { command: 'reset', input: {} } as const;
    const withShortcuts = (keys: readonly (readonly string[])[]) => () =>
      defineComponent({
        model: counter,
        views: { web: view },
        tab,
        shortcuts: keys.map((each, index) => ({
          id: `key${index}`,
          title: '清零',
          keys: each,
          ...reset,
        })),
      });
    expect(withShortcuts([['ctrl+0'], ['Ctrl+0']])).toThrow('快捷键重复了：Ctrl+0');
    expect(withShortcuts([['Mod+K', 'Meta+K']])).toThrow('快捷键重复了：Meta+K');
    expect(withShortcuts([['Cmd+0']])).toThrow('Cmd 不是修饰键');
    expect(withShortcuts([['Meta+S'], ['Ctrl+D', '+']])).not.toThrow();
  });

  test('外壳的键卡片也能声明：里层优先，卡片有焦点时归卡片（需求 0045）', () => {
    const component = defineComponent({
      model: counter,
      views: { web: view },
      tab,
      shortcuts: [{ id: 'reset', title: '清零', keys: ['Meta+W'], command: 'reset', input: {} }],
    });
    expect(component.shortcuts.map((shortcut) => shortcut.keys)).toEqual([['Meta+W']]);
  });

  test('没写命令的快捷键交给视图处理：照样要有 id、名字和键', () => {
    const component = defineComponent({
      model: counter,
      views: { web: view },
      tab,
      shortcuts: [{ id: 'openMenu', title: '打开菜单', keys: ['Shift+F10', 'ContextMenu'] }],
    });
    expect(component.shortcuts[0]?.command).toBeUndefined();
  });
});

function componentOpening(opens: OpensDeclaration): () => unknown {
  return () => defineComponent({ model: counter, views: { web: view }, tab, opens });
}

describe('组件会打开和能接的场景', () => {
  // 只看声明：有 identity、有叫 reveal 的命令
  const viewer = defineModel({
    ...counter,
    type: 'openatelier.test/viewer',
    commands: { reveal: counter.commands.reset },
    identity: () => ({}),
    create: () => ({ state: {}, commands: { reveal: () => undefined } }),
  });

  test('不写就是空的；写了原样留着，声明的顺序不变', () => {
    expect(defineComponent({ model: counter, views: { web: view }, tab }).opens).toEqual({});
    const opens = {
      'openatelier.test/web': { target: 'new' },
      'openatelier.test/text': { target: 'bound', group: 'companion' },
    } as const;
    const component = defineComponent({ model: counter, views: { web: view }, tab, opens });
    expect(Object.keys(component.opens)).toEqual(['openatelier.test/web', 'openatelier.test/text']);
    expect(component.accepts).toEqual([]);
  });

  test('场景 id 写法不对、组名是空的或含 / 时报错', () => {
    expect(componentOpening({ text: { target: 'new' } })).toThrow('会打开的场景的 id');
    expect(
      componentOpening({ 'openatelier.test/text': { target: 'bound', group: 'a/b' } }),
    ).toThrow('不许含 /');
    expect(componentOpening({ 'openatelier.test/text': { target: 'bound', group: '' } })).toThrow(
      '不能是空的',
    );
  });

  test('画布上用的两种能带显示名和图标，原样留着（需求 0152）', () => {
    const opens = {
      'openatelier.test/web': { target: 'new', title: '点开网页', icon: 'globe' },
      'openatelier.test/text': {
        target: 'bound',
        group: 'companion',
        title: { 'zh-CN': '点开文本', en: 'Open text' },
      },
    } as const;
    const component = defineComponent({ model: counter, views: { web: view }, tab, opens });
    expect(component.opens).toEqual(opens);
  });

  test('显示名空的、形状不对，图标空的，设置里往右开的写了显示名：报错（需求 0152）', () => {
    const scene = 'openatelier.test/text';
    expect(componentOpening({ [scene]: { target: 'new', title: ' ' } })).toThrow('title');
    expect(
      componentOpening({ [scene]: { target: 'bound', title: { 'zh-CN': '点开', en: '' } } }),
    ).toThrow('title');
    // @ts-expect-error 故意写成数字：插件不一定用 TypeScript 写，类型挡不住
    expect(componentOpening({ [scene]: { target: 'new', title: 3 } })).toThrow('title');
    expect(componentOpening({ [scene]: { target: 'new', icon: '' } })).toThrow('icon');
    // @ts-expect-error 故意给设置里往右开的写显示名
    expect(componentOpening({ [scene]: { target: 'next', title: '往右开' } })).toThrow(
      '不能写 title',
    );
  });

  test('核心定义的「打开一个对话」场景在核心保留的命名空间里，组件能拿它当会打开的和能接的场景', () => {
    expect(AGENT_SCENE).toBe('openatelier.core/agent');
    const component = defineComponent({
      model: viewer,
      views: { web: view },
      tab,
      opens: { [AGENT_SCENE]: { target: 'bound' } },
      accepts: [AGENT_SCENE],
    });
    expect(Object.keys(component.opens)).toEqual([AGENT_SCENE]);
    expect(component.accepts).toEqual([AGENT_SCENE]);
  });

  test('能接场景的模型要有 identity 和 reveal，有就能过', () => {
    const accepts = ['openatelier.test/text'];
    expect(() => defineComponent({ model: counter, views: { web: view }, tab, accepts })).toThrow(
      'identity 和命令 reveal',
    );
    const component = defineComponent({ model: viewer, views: { web: view }, tab, accepts });
    expect(component.accepts).toEqual(accepts);
    expect(() =>
      defineComponent({ model: viewer, views: { web: view }, tab, accepts: ['text'] }),
    ).toThrow('能接的场景的 id');
  });
});

describe('卡片类型', () => {
  const valid = {
    id: 'openatelier.test/counter',
    title: '计数器',
    icon: 'calculator',
    color: 'blue',
    defaultSize: { w: 6, h: 6 },
    component: 'openatelier.test/counter',
  } as const;

  test('合规的卡片类型原样返回', () => {
    expect(defineCardType(valid)).toBe(valid);
  });

  test('大小小于最小尺寸、高过画布、不是整数时报错', () => {
    expect(() => defineCardType({ ...valid, defaultSize: { w: 3, h: 6 } })).toThrow('defaultSize');
    expect(() => defineCardType({ ...valid, defaultSize: { w: 6, h: 17 } })).toThrow('defaultSize');
    expect(() => defineCardType({ ...valid, defaultSize: { w: 6.5, h: 6 } })).toThrow(
      'defaultSize',
    );
  });

  test('组件 id 写法不对时报错', () => {
    expect(() => defineCardType({ ...valid, component: 'counter' })).toThrow('指向的组件');
  });

  test('颜色不在那几种里时报错', () => {
    // @ts-expect-error 故意写任意色值：插件不一定用 TypeScript 写，类型挡不住
    expect(() => defineCardType({ ...valid, color: '#ff0000' })).toThrow('color');
    // @ts-expect-error 故意写不在那组里的颜色名
    expect(() => defineCardType({ ...valid, color: 'gray' })).toThrow('color');
    for (const color of CARD_COLORS) {
      expect(defineCardType({ ...valid, color }).color).toBe(color);
    }
  });
});

describe('模型的持久化声明', () => {
  const persisted = z.object({ count: z.number() });
  const base = {
    type: 'openatelier.test/saved',
    params: z.object({}),
    commands: {},
    create(_ctx: Context, _params: Record<string, never>) {
      return { state: {}, commands: {}, snapshot: () => ({ count: 0 }) };
    },
  };

  test('persisted 和 persistedVersion 一起写能过；都不写也能过（不存内容）', () => {
    expect(defineModel({ ...base, persisted, persistedVersion: 1 }).persistedVersion).toBe(1);
    expect(defineModel(base).persisted).toBeUndefined();
  });

  test('只写一个、版本不是从 1 开始的整数、不存内容却写了 migrate：都报错', () => {
    expect(() => defineModel({ ...base, persisted })).toThrow('要一起写');
    expect(() => defineModel({ ...base, persistedVersion: 1 })).toThrow('要一起写');
    expect(() => defineModel({ ...base, persisted, persistedVersion: 0 })).toThrow('从 1 开始');
    expect(() => defineModel({ ...base, persisted, persistedVersion: 1.5 })).toThrow('从 1 开始');
    expect(() => defineModel({ ...base, migrate: (raw: unknown) => raw })).toThrow(
      '用不到 migrate',
    );
  });
});

import { describe, expect, test } from 'vitest';
import {
  defineComponent,
  defineModel,
  defineSettingsTab,
  z,
  type Context,
  type SettingsTabDefinition,
} from './index.ts';

const regexTab: SettingsTabDefinition = {
  id: 'carol.regex/settings-tab',
  title: '正则测试',
  icon: 'braces',
  color: 'purple',
  columns: [{ width: 'form', components: ['carol.regex/settings'] }],
};

describe('设置页签的定义（需求 0048）', () => {
  test('写对了原样返回：起始路径、搜索内容都可以不写', () => {
    expect(defineSettingsTab(regexTab)).toBe(regexTab);
  });

  test('页签 id、摆出来的组件 id 写法不对时报错', () => {
    expect(() => defineSettingsTab({ ...regexTab, id: 'regex' })).toThrow('设置页签的 id「regex」');
    expect(() =>
      defineSettingsTab({ ...regexTab, columns: [{ width: 'form', components: ['form'] }] }),
    ).toThrow('设置页签 carol.regex/settings-tab 摆的组件的 id「form」');
  });

  test('一列都没有、一列里没有卡时报错：点开页签不能是空的', () => {
    expect(() => defineSettingsTab({ ...regexTab, columns: [] })).toThrow('至少要摆一列');
    expect(() =>
      defineSettingsTab({ ...regexTab, columns: [{ width: 'form', components: [] }] }),
    ).toThrow('每一列至少一张卡');
  });

  test('颜色、宽度不在给定的几种里时报错：插件不一定用 TypeScript 写', () => {
    expect(() =>
      // @ts-expect-error 故意写一个没有的颜色
      defineSettingsTab({ ...regexTab, color: 'grey' }),
    ).toThrow('color 要是这几种之一');
    expect(() =>
      defineSettingsTab({
        ...regexTab,
        // @ts-expect-error 故意写一个没有的宽度
        columns: [{ width: '520px', components: ['carol.regex/settings'] }],
      }),
    ).toThrow('宽度「520px」要是这几种之一：list、detail、preview、form、wide');
  });
});

describe('往右开下一张的声明（需求 0048）', () => {
  const listModel = defineModel({
    type: 'bob.build/tools',
    params: z.object({}),
    commands: {},
    create(_ctx: Context, _params: Record<string, never>) {
      return { state: {}, commands: {} };
    },
  });
  const spec = {
    model: listModel,
    views: { web: { platform: 'web' } },
    tab: { title: () => '构建工具', icon: () => 'sliders', isDirty: () => false },
  } as const;

  test('组件的 opens 里写 next，宽度可以不写', () => {
    const opens = {
      'bob.build/tool': { target: 'next', width: 'form' },
      'bob.build/mirror': { target: 'next' },
    } as const;
    expect(defineComponent({ ...spec, opens }).opens).toEqual(opens);
  });

  test('宽度不在给定的几种里时报错', () => {
    expect(() =>
      defineComponent({
        ...spec,
        // @ts-expect-error 故意写一个没有的宽度
        opens: { 'bob.build/tool': { target: 'next', width: 'huge' } },
      }),
    ).toThrow('组件 bob.build/tools 的场景 bob.build/tool 的宽度「huge」要是这几种之一');
  });

  test('组件可以起个名字，快捷键清单里这一组用它；不写就没有', () => {
    expect(defineComponent({ ...spec, name: '构建工具' }).name).toBe('构建工具');
    expect(defineComponent(spec).name).toBeUndefined();
  });
});

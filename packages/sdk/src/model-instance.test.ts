import { Context as RootContext, type Context } from 'cordis';
import { z } from 'zod';
import { describe, expect, test, vi } from 'vitest';
import { createModelInstance, ReadOnlyError } from './model-instance.ts';
import { defineModel, type CommandContext } from './model.ts';

interface CounterState {
  readonly count: number;
}

interface Hooks {
  readonly activate?: () => void;
  readonly deactivate?: () => void;
  readonly dispose?: () => void;
}

/** 手动放行的闸门：命令在它上面等着，测试决定什么时候放行，比定时器确定。 */
function createGate() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { opened: promise, open: resolve };
}

function counterModel(hooks: Hooks = {}, gate = createGate()) {
  return defineModel({
    type: 'openatelier.test/counter',
    params: z.object({ start: z.number() }),
    commands: {
      add: {
        input: z.object({ by: z.number() }),
        output: z.number(),
        describe: '加上 by，返回新的数字',
        visibility: 'internal',
        risk: 'safe',
      },
      slowAppend: {
        input: z.object({ by: z.number() }),
        output: z.void(),
        describe: '等闸门放行再加，用来测命令排队',
        visibility: 'internal',
        risk: 'safe',
      },
      broken: {
        input: z.object({}),
        output: z.string().min(3),
        describe: '返回不合 schema 的输出',
        visibility: 'internal',
        risk: 'safe',
      },
    },
    create(_ctx: Context, params: { start: number }) {
      const state: CounterState = { count: params.start };
      return {
        state,
        commands: {
          add: ({ by }, { getState, setState }) => {
            setState({ count: getState().count + by });
            return getState().count;
          },
          slowAppend: async ({ by }, { getState, setState }) => {
            await gate.opened;
            setState({ count: getState().count * 10 + by });
          },
          // 故意返回太短的字符串，验证输出也按 schema 校验
          broken: () => 'ok',
        },
        ...hooks,
      };
    },
  });
}

async function startCounter(hooks?: Hooks) {
  const root = new RootContext();
  const gate = createGate();
  const model = await createModelInstance({
    parent: root,
    id: 'tab_counter',
    definition: counterModel(hooks, gate),
    params: { start: 1 },
  });
  return { root, model, gate };
}

describe('模型实例', () => {
  test('调命令改状态，返回输出，并通知订阅者', async () => {
    const { model } = await startCounter();
    const listener = vi.fn<() => void>();
    model.subscribe(listener);
    await expect(model.dispatch('add', { by: 2 })).resolves.toBe(3);
    expect(model.getState()).toEqual({ count: 3 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(model.id).toBe('tab_counter');
    expect(model.type).toBe('openatelier.test/counter');
  });

  test('同一个实例的命令按调用顺序执行，前一条没完后一条等着', async () => {
    const { model, gate } = await startCounter();
    const slow = model.dispatch('slowAppend', { by: 2 });
    const fast = model.dispatch('add', { by: 5 });
    await Promise.resolve();
    expect(model.getState()).toEqual({ count: 1 });
    gate.open();
    await Promise.all([slow, fast]);
    expect(model.getState()).toEqual({ count: 17 });
  });

  test('输入不合 schema、输出不合 schema、命令不存在，都拒掉，状态不变，后面的命令照常执行', async () => {
    const { model } = await startCounter();
    // @ts-expect-error 故意传错类型
    await expect(model.dispatch('add', { by: 'two' })).rejects.toThrow('expected number');
    await expect(model.dispatch('broken', {})).rejects.toThrow('Too small');
    // @ts-expect-error 故意调不存在的命令
    await expect(model.dispatch('missing', {})).rejects.toThrow('没有命令 missing');
    await expect(model.dispatch('add', { by: 1 })).resolves.toBe(2);
  });

  test('参数不合 schema 时建不起来', async () => {
    const root = new RootContext();
    const creating = createModelInstance({
      parent: root,
      id: 'tab_bad',
      definition: counterModel(),
      params: { start: 'x' },
    });
    await expect(creating).rejects.toThrow('建不起来');
  });

  test('create 抛错时建不起来，错误带着原因', async () => {
    const root = new RootContext();
    const failing = defineModel({
      type: 'openatelier.test/failing',
      params: z.object({}),
      commands: {},
      create(): never {
        throw new Error('create 坏了');
      },
    });
    const creating = createModelInstance({
      parent: root,
      id: 'tab_failing',
      definition: failing,
      params: {},
    });
    await expect(creating).rejects.toMatchObject({ cause: new Error('create 坏了') });
  });

  test('暂停、恢复只在状态真的变化时调模型的钩子；钩子出错只记日志', async () => {
    const activate = vi.fn<() => void>();
    const deactivate = vi.fn<() => void>(() => {
      throw new Error('deactivate 坏了');
    });
    const { root, model } = await startCounter({ activate, deactivate });
    model.activate();
    model.activate();
    expect(activate).toHaveBeenCalledTimes(1);
    expect(model.isActive).toBe(true);
    model.deactivate();
    model.deactivate();
    expect(deactivate).toHaveBeenCalledTimes(1);
    expect(model.isActive).toBe(false);
    const errors = root.logger.buffer.filter((message) => message.type === 'error');
    expect(errors.map((message) => String(message.args[0]))).toContain(
      '模型 tab_counter 的 deactivate() 出错了',
    );
  });

  test('销毁时取消还在执行的命令、调模型的 dispose，之后的命令都拒掉', async () => {
    const dispose = vi.fn<() => void>();
    const root = new RootContext();
    let isCancelSeen = false;
    const waiting = defineModel({
      type: 'openatelier.test/waiting',
      params: z.object({}),
      commands: {
        wait: {
          input: z.object({}),
          output: z.void(),
          describe: '等到被取消',
          visibility: 'internal',
          risk: 'read',
        },
      },
      create(_ctx: Context, _params: Record<string, never>) {
        return {
          state: {},
          commands: {
            wait: (_input, { signal }) =>
              new Promise<void>((resolve) => {
                signal.onCancel(() => {
                  isCancelSeen = signal.isCancelled;
                  resolve();
                });
              }),
          },
          dispose,
        };
      },
    });
    const model = await createModelInstance({
      parent: root,
      id: 'tab_waiting',
      definition: waiting,
      params: {},
    });
    const pending = model.dispatch('wait', {});
    await Promise.resolve();
    await model.dispose();
    await pending;
    expect(isCancelSeen).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(1);
    await expect(model.dispatch('wait', {})).rejects.toThrow('已经销毁');
  });
});

/** 测试里的外部来源：模型在 start 里订阅它，测试推一个值过去。 */
function createSource(initial: number) {
  const listeners = new Set<(value: number) => void>();
  let current = initial;
  return {
    current: () => current,
    subscribe(listener: (value: number) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    push(value: number): void {
      current = value;
      listeners.forEach((listener) => listener(value));
    },
    listenerCount: () => listeners.size,
  };
}

/** 在 start 里先对齐来源现在的值、再订阅，把推来的值写进状态；命令 read 读回状态。 */
function followerModel(source: ReturnType<typeof createSource>) {
  return defineModel({
    type: 'openatelier.test/follower',
    params: z.object({}),
    commands: {
      read: {
        input: z.object({}),
        output: z.number(),
        describe: '读回现在的值',
        visibility: 'internal',
        risk: 'read',
      },
    },
    create(_ctx: Context, _params: Record<string, never>) {
      const state: CounterState = { count: 0 };
      return {
        state,
        commands: { read: (_input, { getState }) => getState().count },
        start: ({ setState, signal }) => {
          setState({ count: source.current() });
          signal.onCancel(source.subscribe((value) => setState({ count: value })));
        },
      };
    },
  });
}

describe('模型的 start（需求 0036）', () => {
  test('建好后调 start：里面能马上改状态，订阅的回调里改状态通知订阅者，命令读到的是同一份', async () => {
    const source = createSource(3);
    const model = await createModelInstance({
      parent: new RootContext(),
      id: 'tab_follower',
      definition: followerModel(source),
      params: {},
    });
    expect(model.getState()).toEqual({ count: 3 });
    const listener = vi.fn<() => void>();
    model.subscribe(listener);
    source.push(7);
    expect(model.getState()).toEqual({ count: 7 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(await model.dispatch('read', {})).toBe(7);
  });

  test('销毁时 self.signal 取消：模型放下订阅，之后再改状态不生效、不通知', async () => {
    const source = createSource(0);
    const model = await createModelInstance({
      parent: new RootContext(),
      id: 'tab_follower',
      definition: followerModel(source),
      params: {},
    });
    const listener = vi.fn<() => void>();
    model.subscribe(listener);
    expect(source.listenerCount()).toBe(1);
    await model.dispose();
    expect(source.listenerCount()).toBe(0);
    source.push(9);
    expect(model.getState()).toEqual({ count: 0 });
    expect(listener).not.toHaveBeenCalled();
  });

  test('start 抛错时建不起来，错误带着原因；它已经拿起的订阅跟着放下，模型的 dispose 照样调', async () => {
    const source = createSource(0);
    const dispose = vi.fn<() => void>();
    const broken = defineModel({
      type: 'openatelier.test/broken-start',
      params: z.object({}),
      commands: {},
      create(_ctx: Context, _params: Record<string, never>) {
        return {
          state: {},
          commands: {},
          start: ({ signal }) => {
            signal.onCancel(source.subscribe(() => undefined));
            throw new Error('start 坏了');
          },
          dispose,
        };
      },
    });
    const creating = createModelInstance({
      parent: new RootContext(),
      id: 'tab_broken_start',
      definition: broken,
      params: {},
    });
    await expect(creating).rejects.toMatchObject({ cause: new Error('start 坏了') });
    await vi.waitFor(() => expect(source.listenerCount()).toBe(0));
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe('技术验证：cordis 在浏览器里跑模型', () => {
  test('模型挂在另一个模型下面：外面的销毁时，它下面的模型一起销毁', async () => {
    const root = new RootContext();
    const canvasDispose = vi.fn<() => void>();
    const tabDispose = vi.fn<() => void>();
    const canvas = await createModelInstance({
      parent: root,
      id: 'canvas_a',
      definition: counterModel({ dispose: canvasDispose }),
      params: { start: 0 },
    });
    const tab = await createModelInstance({
      parent: canvas.context,
      id: 'tab_a',
      definition: counterModel({ dispose: tabDispose }),
      params: { start: 0 },
    });
    expect(tab.context.fiber.parent.fiber.name).toBe('canvas_a');
    await canvas.dispose();
    expect(canvasDispose).toHaveBeenCalledTimes(1);
    expect(tabDispose).toHaveBeenCalledTimes(1);
    await expect(tab.dispatch('add', { by: 1 })).rejects.toThrow('已经销毁');
  });
});

describe('模型实例的持久化和只读', () => {
  interface Saved {
    readonly text: string;
  }

  function savedModel(snapshot?: (state: Saved) => Saved) {
    return defineModel({
      type: 'openatelier.test/saved',
      params: z.object({}),
      // 「存不了」这几个字不合 persisted：用来测 snapshot 的结果要校验
      persisted: z.object({ text: z.string().refine((text) => text !== '存不了') }),
      persistedVersion: 1,
      commands: {
        write: {
          input: z.object({ text: z.string() }),
          output: z.void(),
          describe: '写字',
          visibility: 'internal',
          risk: 'safe',
        },
        read: {
          input: z.object({}),
          output: z.string(),
          describe: '读字',
          visibility: 'internal',
          risk: 'read',
        },
      },
      create(_ctx: Context, _params: Record<string, never>, persisted: Saved | undefined) {
        const state: Saved = persisted ?? { text: '' };
        return {
          state,
          commands: {
            write: ({ text }, { setState }) => setState({ text }),
            read: (_input, { getState }) => getState().text,
          },
          ...(snapshot === undefined ? {} : { snapshot }),
        };
      },
    });
  }

  test('读出来的内容交给 create；snapshot 的结果按 persisted 校验后交出去', async () => {
    const model = await createModelInstance({
      parent: new RootContext(),
      id: 'tab_saved',
      definition: savedModel(({ text }) => ({ text })),
      params: {},
      persisted: { text: '存过的' },
    });
    expect(model.getState()).toEqual({ text: '存过的' });
    await model.dispatch('write', { text: '新的' });
    expect(model.snapshot()).toEqual({ text: '新的' });
  });

  test('snapshot 的结果不合 persisted 时抛错；声明了 persisted 却没返回 snapshot 时建不起来', async () => {
    const wrong = await createModelInstance({
      parent: new RootContext(),
      id: 'tab_wrong',
      definition: savedModel(() => ({ text: '存不了' })),
      params: {},
    });
    expect(() => wrong.snapshot()).toThrow('Invalid input');
    await expect(
      createModelInstance({
        parent: new RootContext(),
        id: 'tab_none',
        definition: savedModel(),
        params: {},
      }),
    ).rejects.toThrow('建不起来');
  });

  test('只读时 risk 不是 read 的命令都被拒掉，read 的照常', async () => {
    let isReadOnly = true;
    const model = await createModelInstance({
      parent: new RootContext(),
      id: 'tab_read_only',
      definition: savedModel(({ text }) => ({ text })),
      params: {},
      isReadOnly: () => isReadOnly,
    });
    await expect(model.dispatch('write', { text: '改不了' })).rejects.toBeInstanceOf(ReadOnlyError);
    await expect(model.dispatch('read', {})).resolves.toBe('');
    isReadOnly = false;
    await model.dispatch('write', { text: '能改了' });
    expect(model.getState()).toEqual({ text: '能改了' });
  });
});

function oneCommand(risk: 'read' | 'safe' | 'destructive' | 'privileged') {
  return {
    input: z.object({}),
    output: z.void(),
    describe: risk,
    visibility: 'internal',
    risk,
  } as const;
}

// 执行了就把命令名记进状态
function recordRun(name: string) {
  return (_input: unknown, self: CommandContext<readonly string[]>): void =>
    self.setState([...self.getState(), name]);
}

// 四个等级各一条命令
const leveledModel = defineModel({
  type: 'openatelier.test/leveled',
  params: z.object({}),
  commands: {
    look: oneCommand('read'),
    move: oneCommand('safe'),
    discard: oneCommand('destructive'),
    runCode: oneCommand('privileged'),
  },
  create(_ctx: Context, _params: Record<string, never>) {
    const ran: readonly string[] = [];
    return {
      state: ran,
      commands: {
        look: recordRun('look'),
        move: recordRun('move'),
        discard: recordRun('discard'),
        runCode: recordRun('runCode'),
      },
    };
  },
});

describe('只读按风险逐级拦（需求 0122）', () => {
  test.each([
    { command: 'move', risk: 'safe' },
    { command: 'discard', risk: 'destructive' },
    { command: 'runCode', risk: 'privileged' },
  ] as const)('只读时 $risk 的命令抛 ReadOnlyError、不执行', async ({ command }) => {
    const model = await createModelInstance({
      parent: new RootContext(),
      id: 'tab_leveled',
      definition: leveledModel,
      params: {},
      isReadOnly: () => true,
    });
    await expect(model.dispatch(command, {})).rejects.toThrow(
      new ReadOnlyError(`现在是只读的，命令 ${command} 不执行`),
    );
    expect(model.getState()).toEqual([]);
  });

  test('只读时 read 的命令照常执行', async () => {
    const model = await createModelInstance({
      parent: new RootContext(),
      id: 'tab_leveled',
      definition: leveledModel,
      params: {},
      isReadOnly: () => true,
    });
    await model.dispatch('look', {});
    expect(model.getState()).toEqual(['look']);
  });
});

// 前面占着队列的一条、要用户手势的一条、普通的一条；都把命令名记进状态（需求 0165）
function gestureModel(gate: ReturnType<typeof createGate>) {
  return defineModel({
    type: 'openatelier.test/gesture',
    params: z.object({}),
    commands: {
      hold: oneCommand('safe'),
      grab: { ...oneCommand('read'), runsInGesture: true },
      grabAndChange: { ...oneCommand('safe'), runsInGesture: true },
      after: oneCommand('safe'),
    },
    create(_ctx: Context, _params: Record<string, never>) {
      const ran: readonly string[] = [];
      return {
        state: ran,
        commands: {
          hold: async (_input: unknown, self: CommandContext<readonly string[]>) => {
            await gate.opened;
            recordRun('hold')(_input, self);
          },
          grab: recordRun('grab'),
          grabAndChange: recordRun('grabAndChange'),
          after: recordRun('after'),
        },
      };
    },
  });
}

async function startGesture(isReadOnly = false) {
  const gate = createGate();
  const model = await createModelInstance({
    parent: new RootContext(),
    id: 'tab_gesture',
    definition: gestureModel(gate),
    params: {},
    isReadOnly: () => isReadOnly,
  });
  return { model, gate };
}

describe('要用户手势的命令当场执行（需求 0165）', () => {
  test('前面的命令还没跑完：runsInGesture 的在 dispatch 返回之前就执行了，不等它', async () => {
    const { model, gate } = await startGesture();
    const held = model.dispatch('hold', {});
    const grabbed = model.dispatch('grab', {});
    expect(model.getState()).toEqual(['grab']);
    await grabbed;
    gate.open();
    await held;
    expect(model.getState()).toEqual(['grab', 'hold']);
  });

  test('普通命令照旧排队：等前面那条，不因为插进来的一条而提前', async () => {
    const { model, gate } = await startGesture();
    const held = model.dispatch('hold', {});
    await model.dispatch('grab', {});
    const after = model.dispatch('after', {});
    await Promise.resolve();
    expect(model.getState()).toEqual(['grab']);
    gate.open();
    await Promise.all([held, after]);
    expect(model.getState()).toEqual(['grab', 'hold', 'after']);
  });

  test('只读时照样按风险拦：不是 read 的抛 ReadOnlyError、不执行', async () => {
    const { model } = await startGesture(true);
    await expect(model.dispatch('grabAndChange', {})).rejects.toBeInstanceOf(ReadOnlyError);
    await model.dispatch('grab', {});
    expect(model.getState()).toEqual(['grab']);
  });
});

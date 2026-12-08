import {
  parseStateJson,
  parseStateValue,
  type JsonValue,
  type StateDefinition,
  type StateStore,
  type StateUpdate,
  type z,
} from '@openatelier/sdk';

/** 内存里的插件状态；测试还能跟别的窗口改了一样换掉值、让下一次改失败。 */
export interface MemoryState extends StateStore {
  /**
   * 跟别的窗口、后台半改了一样，把这份状态整个换成 `value`（按声明查过），值变了就通知 `watch` 的。
   * @throws `RemoteError`（`INVALID_INPUT`）`value` 不合声明时
   */
  write<Schema extends z.ZodType>(state: StateDefinition<Schema>, value: StateUpdate<Schema>): void;
  /** 下一次 `update` 抛 `error`，什么都不改；用来测离线（`UNAVAILABLE`）、冲突这类失败。 */
  failNextUpdate(error: Error): void;
}

/**
 * 建一份内存里的 `ctx.state`（需求 0110 的接口，0116 加的替身），给测模型的 `createTestModel` 用：一开始什么都没存，
 * 全是默认值。按状态名分开存，不分插件（一个测试只测一个插件）；读、校验、冻结跟真的一样走 sdk 的同一套函数，
 * 值变了才通知。`watch` 不挂在调用方的 fiber 上，测试结束时整份丢掉就是了。
 */
export function createMemoryState(): MemoryState {
  const stored = new Map<string, JsonValue>();
  const listeners = new Map<() => void, string>();
  let nextFailure: Error | undefined;
  const store = (name: string, value: JsonValue): void => {
    const isChanged = JSON.stringify(stored.get(name)) !== JSON.stringify(value);
    if (!isChanged) {
      return;
    }
    stored.set(name, value);
    for (const [listener, watched] of listeners) {
      if (watched === name) {
        listener();
      }
    }
  };
  return {
    get: (state) => parseStateJson(state, stored.get(state.name)),
    watch: (state, listener) => {
      // 同一个函数可以看几份，各包一层分开记
      const entry = (): void => listener();
      listeners.set(entry, state.name);
      return () => {
        listeners.delete(entry);
      };
    },
    update: async (state, updater) => {
      const failure = nextFailure;
      nextFailure = undefined;
      if (failure !== undefined) {
        throw failure;
      }
      const current = parseStateJson(state, stored.get(state.name));
      store(state.name, parseStateValue(state, updater(current)));
    },
    write: (state, value) => store(state.name, parseStateValue(state, value)),
    failNextUpdate: (error) => {
      nextFailure = error;
    },
  };
}

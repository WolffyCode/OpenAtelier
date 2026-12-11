import {
  assertConfigScope,
  resolveConfig,
  type ConfigDefinition,
  type ConfigItems,
  type ConfigScope,
} from '@openatelier/config';
import { editConfigText, readConfigText } from '@openatelier/config/file';
import type { ConfigChange, ConfigProblem } from '@openatelier/protocol';
import type { ConfigStore, ScopedConfigStore } from '@openatelier/sdk';

/** 内存里的配置；测试还能跟手改文件一样换掉值、让文件出问题、让下一次改失败、看都改了什么。 */
export interface MemoryConfig extends ConfigStore {
  /** 每次 `update` 收到的：哪一类、改了哪几项，按先后。 */
  readonly updates: readonly MemoryConfigUpdate[];
  /** 跟手改了文件一样，一类里写了的项整个换成 `values`。 */
  write(category: string, values: ConfigItems): void;
  setProblems(category: string, problems: readonly ConfigProblem[]): void;
  /** 下一次 `update` 抛 `error`，什么都不改。 */
  failNextUpdate(error: Error): void;
}

/** {@link MemoryConfig} 收到的一次改动。 */
export interface MemoryConfigUpdate {
  readonly category: string;
  readonly changes: readonly ConfigChange[];
}

/**
 * 建一份内存里的 `ctx.config`（需求 0050）：一开始什么都没写，全是默认值。改动照 host 那样落在文件的文字上，
 * 只是不写盘，也不查值合不合规则。范围照真的核（需求 0245）：直接调的只收设备范围，`forHost` 不管哪台都给同一份、
 * 只收主机范围。
 */
export function createMemoryConfig(): MemoryConfig {
  const { files, ...controls } = createMemoryFiles();
  return { ...controls, ...scoped(files, 'device'), forHost: () => scoped(files, 'host') };
}

// 内存里的配置文件本身，不分范围
function createMemoryFiles(): Omit<MemoryConfig, keyof ConfigStore> & {
  readonly files: ScopedConfigStore;
} {
  const texts = new Map<string, string>();
  const problems = new Map<string, readonly ConfigProblem[]>();
  const listeners = new Map<() => void, string>();
  const updates: MemoryConfigUpdate[] = [];
  let nextFailure: Error | undefined;
  const textOf = ({ category }: ConfigDefinition): string => texts.get(category) ?? '';
  const notify = (category: string): void => {
    for (const [listener, watched] of listeners) {
      if (watched === category) {
        listener();
      }
    }
  };
  const writeText = (category: string, text: string): void => {
    texts.set(category, text);
    notify(category);
  };
  const files: ScopedConfigStore = {
    get: (config) => {
      const reading = readConfigText(config, textOf(config));
      return resolveConfig(config, reading.kind === 'read' ? reading.values : {});
    },
    problems: ({ category }) => problems.get(category) ?? [],
    watch: ({ category }, listener) => {
      // 同一个函数可以看几类，各包一层分开记
      const entry = (): void => listener();
      listeners.set(entry, category);
      return () => listeners.delete(entry);
    },
    update: async (config, changes) => {
      const failure = nextFailure;
      nextFailure = undefined;
      if (failure !== undefined) {
        throw failure;
      }
      updates.push({ category: config.category, changes });
      writeText(config.category, editConfigText(config, textOf(config), changes));
    },
  };
  return {
    files,
    updates,
    write: (category, values) => writeText(category, JSON.stringify(values)),
    setProblems: (category, next) => {
      problems.set(category, next);
      notify(category);
    },
    failNextUpdate: (error) => {
      nextFailure = error;
    },
  };
}

// 只收 `scope` 范围的分类，照页面上真的配置那样核
function scoped<Scope extends ConfigScope>(
  files: ScopedConfigStore,
  scope: Scope,
): ScopedConfigStore<Scope> {
  return {
    get: (config) => {
      assertConfigScope(config, scope);
      return files.get(config);
    },
    problems: (config) => {
      assertConfigScope(config, scope);
      return files.problems(config);
    },
    watch: (config, listener) => {
      assertConfigScope(config, scope);
      return files.watch(config, listener);
    },
    update: (config, changes) => {
      assertConfigScope(config, scope);
      return files.update(config, changes);
    },
  };
}

// 选择器记住的东西（需求 0116）：都在插件状态里，存在本机 host 上，重开还在；每份是什么、怎么存见 shared 的声明
import type { HostId, StateStore } from '@openatelier/sdk';
import {
  lastDirectories,
  pickerPreferences,
  RECENT_DIRECTORY_LIMIT,
  recentDirectories,
  type PickerPreferences,
  type RecentDirectory,
} from '../../shared/index.ts';

/** 一种用法在一台电脑上：停在哪按它分开记。 */
interface RememberPlace {
  readonly hostId: HostId;
  readonly rememberKey: string;
}

/**
 * 选择器记住的东西：每种用法（`rememberKey`）在每台电脑上停在哪个目录、每台电脑最近选过的目录、全局的看法。
 * 读是同步的（本机 host 的值还没到时是上次留在本地的，没有就是默认值）；写发出去不等，写不进去只记警告：
 * 这次的选择照常交出去，只是下次少记一条。
 */
export interface PickerMemory {
  lastDirectory(place: RememberPlace): string | undefined;
  rememberDirectory(place: RememberPlace, path: string): void;
  /** 这台电脑上最近选过的目录，最近的在前。 */
  recentDirectories(hostId: HostId): readonly RecentDirectory[];
  /** 在这台电脑上选了一个目录：挪到最近使用的最前面，只留最近的几个。 */
  rememberRecent(hostId: HostId, recent: RecentDirectory): void;
  preferences(): PickerPreferences;
  updatePreferences(change: Partial<PickerPreferences>): void;
  /**
   * 最近选过的目录或看法变了（本机 host 的值刚到、别的窗口改了）就调 `listener`。挂在调用方（选择器的模型）的上下文上，
   * 选择器关掉时自动退订。停在哪不看：它只在打开时用一次。
   */
  watch(listener: () => void): void;
}

/**
 * 在一个选择器的模型上建它的记忆：`state` 是模型拿到的 `ctx.state`（框架按模型认出是这个插件的），`warn` 记写不进去的原因。
 */
export function createPickerMemory(deps: {
  readonly state: StateStore;
  readonly warn: (message: string, error: unknown) => void;
}): PickerMemory {
  const { state, warn } = deps;
  const write = (what: string, written: Promise<void>): void => {
    void written.catch((error: unknown) => warn(`选择器记不住${what}`, error));
  };
  return {
    lastDirectory: ({ hostId, rememberKey }) => state.get(lastDirectories)[hostId]?.[rememberKey],
    rememberDirectory: ({ hostId, rememberKey }, path) => {
      write(
        '停在哪个目录',
        state.update(lastDirectories, (current) => ({
          ...current,
          [hostId]: { ...current[hostId], [rememberKey]: path },
        })),
      );
    },
    recentDirectories: (hostId) => state.get(recentDirectories)[hostId] ?? [],
    rememberRecent: (hostId, recent) => {
      write(
        '最近选过的目录',
        state.update(recentDirectories, (current) => {
          const others = (current[hostId] ?? []).filter((each) => each.path !== recent.path);
          return { ...current, [hostId]: [recent, ...others].slice(0, RECENT_DIRECTORY_LIMIT) };
        }),
      );
    },
    preferences: () => state.get(pickerPreferences),
    updatePreferences: (change) => {
      write(
        '看法',
        state.update(pickerPreferences, (current) => ({ ...current, ...change })),
      );
    },
    watch: (listener) => {
      state.watch(recentDirectories, listener);
      state.watch(pickerPreferences, listener);
    },
  };
}

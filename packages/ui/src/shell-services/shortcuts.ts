import {
  pageContractOf,
  type RegisteredCommand,
  type ShellCommand,
  type ShortcutBinding,
  type ShortcutGroup,
} from '@openatelier/sdk';
import { shellShortcutsRules } from '@openatelier/protocol';
import type { CollectScopes } from '../shortcuts.tsx';

/**
 * 内核的命令登记表和按键分发 `openatelier.shell/shortcuts`（需求 0264、0273）：外壳的几块按主人整组登记自己的命令；
 * 正显示的那一页（画布、设置）登记它那几层按键。
 */
export interface ShortcutsApi {
  /**
   * 登记一组命令；回撤掉的函数。`isCoverable` 的整窗面板（设置）盖着时不做事。
   * @throws 名字跟已经登记的撞了时
   */
  registerCommands(
    commands: readonly ShellCommand[],
    options?: { readonly isCoverable?: boolean },
  ): () => void;
  /** 登记着的命令，按登记先后。 */
  registeredCommands(): readonly RegisteredCommand[];
  /** 插件登记的全局快捷键，键是默认键（生效的键按覆盖表算），按登记先后；`run` 出错只记日志。 */
  globalShortcuts(): readonly ShortcutBinding[];
  /**
   * 正显示的那一页登记它那几层（需求 0045）：焦点所在的卡里的弹层、页签内容、焦点卡、全局；回撤掉的函数。同一时刻只认最后
   * 登记的那一页。
   */
  setPageScopes(collect: CollectScopes): () => void;
  /** 全部命令和快捷键，按主人分组（设置的「快捷键」页和搜索用，需求 0283）。 */
  list(): readonly ShortcutGroup[];
  /** 命令、快捷键登记变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 命令登记表的契约。 */
export const shortcutsContract = pageContractOf<ShortcutsApi>(shellShortcutsRules);

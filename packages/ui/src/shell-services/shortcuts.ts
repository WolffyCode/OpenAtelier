import { pageContractOf, type RegisteredCommand, type ShellCommand } from '@openatelier/sdk';
import { shellShortcutsRules } from '@openatelier/protocol';

/** 内核的命令登记表 `openatelier.shell/shortcuts`（需求 0264）：外壳的几块按主人整组登记自己的命令。 */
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
}

/** 命令登记表的契约。 */
export const shortcutsContract = pageContractOf<ShortcutsApi>(shellShortcutsRules);

import { createContext, useContext } from 'react';

/**
 * 安全模式页要页面入口交进来的几样（需求 0267）：重新载入界面、拷贝文字；Mac 客户端主进程那几样（重新启动、打开日志
 * 文件夹）浏览器页面里没有，是 `undefined`，按钮就不画。
 */
export interface SafeModeActions {
  readonly reloadPage: () => void;
  readonly copyText: (text: string) => Promise<void>;
  /** 「进画布」：这个窗口整页重载以后不再先出（入口记一笔）。 */
  readonly onEnterCanvas: () => void;
  readonly desktop:
    | {
        /** 整个重开应用：`isSafeMode` 为真是以安全模式重开。 */
        readonly restart: (isSafeMode: boolean) => void;
        readonly openLogFolder: () => void;
      }
    | undefined;
}

export const SafeModeActionsContext = createContext<SafeModeActions | undefined>(undefined);

/** 入口交进来的安全模式页动作；没交（测试只画工作台时）是 `undefined`，那几个按钮不画。 */
export function useSafeModeActions(): SafeModeActions | undefined {
  return useContext(SafeModeActionsContext);
}

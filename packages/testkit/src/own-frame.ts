import { commands } from 'vitest/browser';

// Vitest 浏览器模式在同一个页面里一个测试文件换一个 iframe，userEvent 这类命令由测试进程里的 Playwright 按名字找这个
// iframe。测试页发命令走 Vitest 自己的连接，比 Playwright 收「旧 iframe 摘掉、新 iframe 挂上」的事件快：机器忙时
// 头一条命令会找到上一个文件那个已经摘掉的 iframe，报 `Frame was detached`，错记在这个文件的头一条 userEvent 上
// （需求 0121）。每个浏览器测试文件开跑前先等测试进程认出这个文件自己的 iframe。
declare module 'vitest/browser' {
  interface BrowserCommands {
    /** 等测试进程里的 Playwright 认出当前测试文件的 iframe（vitest.config.ts 里登记）。 */
    waitForOwnFrame: () => Promise<void>;
  }
}

await commands.waitForOwnFrame();

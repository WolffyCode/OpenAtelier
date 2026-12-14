import { defineMessages } from '@openatelier/sdk';

/** 回声卡的界面文案（需求 0295）。 */
export const messages = defineMessages({
  'zh-CN': {
    echoCard: '回声卡',
    input: '要发的字',
    send: '发送',
    reply: '回来的：{text}（{by} 说的，回声服务 {version}）',
    status: '服务状态：{state}',
    ticks: 'ticks：{n}',
    noTicks: 'ticks：还没收到',
    badges: '徽章',
    startedAt: '模型起来的时间：{startedAt}',
    count: '只在内存里的计数：{count}',
    bump: '加一',
    reopen: '这张卡不知道对着哪台主机，关掉重开',
    failed: '没发成：{message}',
    unavailable: '这台主机没这项能力',
  },
  en: {
    echoCard: 'Echo card',
    input: 'Text to send',
    send: 'Send',
    reply: 'Reply: {text} (by {by}, echo service {version})',
    status: 'Service status: {state}',
    ticks: 'Ticks: {n}',
    noTicks: 'Ticks: none yet',
    badges: 'Badges',
    startedAt: 'Model started at {startedAt}',
    count: 'In-memory count: {count}',
    bump: 'Add one',
    reopen: 'This card does not know which host it is for. Close it and open it again.',
    failed: 'Not sent: {message}',
    unavailable: 'This host does not have this capability',
  },
});

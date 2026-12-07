import { defineMessages } from '@openatelier/sdk';

/** 示例计数卡的中英文文案。 */
export const messages = defineMessages({
  'zh-CN': {
    title: '后台计数',
    increment: '加一',
    connecting: '正在连接 host…',
    offline: '与 host 的连接已断开，等待重连',
    rejected: 'host 拒绝了连接，请检查凭据或协议版本',
    notInstalled: '这台 host 没装插件「{plugin}」',
    notRunning: '插件「{plugin}」在这台 host 上没在运行',
    mismatch: '版本不匹配：这边第 {page} 级，host 第 {host} 级',
    failed: '计数服务暂时不可用',
  },
  en: {
    title: 'Host counter',
    increment: 'Increment',
    connecting: 'Connecting to host…',
    offline: 'Disconnected from host; waiting to reconnect',
    rejected: 'The host rejected the connection; check credentials or protocol version',
    notInstalled: 'This host does not have the “{plugin}” plugin',
    notRunning: 'The “{plugin}” plugin is not running on this host',
    mismatch: 'Version mismatch: page contract {page}, host contract {host}',
    failed: 'The counter service is unavailable',
  },
});

import type { DisplayText, PluginDiagnosticInfo, PluginOperation } from '@openatelier/protocol';
import { formatMessage } from '@openatelier/sdk';
import { useDisplayText, useText } from '@openatelier/ui';
import type { PluginCardAction, PluginCardView } from '../models/plugin-cards.ts';
import type { NoticeView } from '../models/plugin-notices.ts';
import type { PluginActionFailure } from '../models/plugins.ts';
import { pluginMessages } from '../plugin-messages.ts';

type Texts = ReturnType<typeof pluginMessages.pick>;
type Params = Readonly<Record<string, string | number>>;

// 还没填上的 `{参数}` 连同前面引出它的冒号一起去掉：host 报的诊断不一定带齐文案要的参数
const LEFT_PLACEHOLDER = /[：:]?\s*\{\w+\}/gu;
const PERCENT = 100;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** 按键名取文案；表里没有（host 报了更新的码）回 undefined。 */
function lookup(texts: Texts, key: string): string | undefined {
  return Object.hasOwn(texts, key) ? (texts as Readonly<Record<string, string>>)[key] : undefined;
}

function filled(template: string, params: Params): string {
  return formatMessage(template, params).replaceAll(LEFT_PLACEHOLDER, '');
}

/** 一条诊断写成一句话：码表里有的按文案填参数；认不出的原样写码和参数。 */
function diagnosticTextOf(texts: Texts, info: PluginDiagnosticInfo, extra: Params = {}): string {
  const params = { ...info.params, ...extra };
  const template = lookup(texts, `diag:${info.code}`);
  if (template === undefined) {
    const shown = Object.entries(params)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(' ');
    return shown === '' ? info.code : `${info.code}（${shown}）`;
  }
  const { cause, ...rest } = params;
  // 原因也是一个码：带着其余的参数再查一次，写成话（不再带 cause，免得自己套自己）
  const causeText =
    typeof cause === 'string' ? diagnosticTextOf(texts, { code: cause, params: rest }) : undefined;
  return filled(template, causeText === undefined ? params : { ...params, cause: causeText });
}

function operationTextOf(texts: Texts, operation: PluginOperation): string {
  const template = lookup(texts, `operation:${operation.kind}`);
  if (template === undefined) {
    return formatMessage(texts.operationUnknown, { kind: operation.kind });
  }
  const percent = Math.round((operation.progress ?? 0) * PERCENT);
  return formatMessage(template, { percent });
}

// 只写一个词、不带参数的主操作
const PLAIN_ACTION_KEYS = {
  update: 'actionUpdate',
  reinstall: 'actionReinstall',
  retry: 'actionRetry',
  details: 'actionDetails',
  logs: 'actionLogs',
  toggle: 'enable',
  locked: 'actionLocked',
  install: 'actionInstall',
  installed: 'actionInstalled',
  import: 'actionImport',
} as const;

function actionTextOf(texts: Texts, action: PluginCardAction): string {
  if (action.kind === 'progress') {
    return operationTextOf(texts, action.operation);
  }
  if (action.kind === 'needs-app') {
    return formatMessage(texts.needsApp, { minApp: action.minApp });
  }
  if (action.kind === 'rollback') {
    return formatMessage(texts.actionRollback, { version: action.version });
  }
  return texts[PLAIN_ACTION_KEYS[action.kind]];
}

// 一个时刻离现在多久：刚刚、几分钟前、几小时前，再早写日子和时刻
function agoTextOf(texts: Texts, at: string, now: number): string {
  const age = now - Date.parse(at);
  if (age < MINUTE_MS) {
    return texts.agoJustNow;
  }
  if (age < HOUR_MS) {
    return formatMessage(texts.agoMinutes, { minutes: Math.floor(age / MINUTE_MS) });
  }
  if (age < DAY_MS) {
    return formatMessage(texts.agoHours, { hours: Math.floor(age / HOUR_MS) });
  }
  return new Date(at).toLocaleString();
}

function checkedTextOf(texts: Texts, fetchedAt: string | null, now: number): string {
  if (fetchedAt === null) {
    return texts.checkedNever;
  }
  return formatMessage(texts.checkedAgo, { ago: agoTextOf(texts, fetchedAt, now) });
}

// 顶上一条提示写成一句话：host 的按诊断码表写，页面算的按 notice: 写（上次拉到的时间写成「几分钟前」）
function noticeTextOf(
  texts: Texts,
  notice: NoticeView,
  shown: { readonly name: string | undefined; readonly now: number },
): string {
  const extra = shown.name === undefined ? {} : { name: shown.name };
  if (notice.wording === 'uninstalled-personal') {
    return formatMessage(texts.uninstalledPersonalNotice, extra);
  }
  if (notice.wording === 'diagnostic') {
    return diagnosticTextOf(texts, { code: notice.code, params: notice.params }, extra);
  }
  const template = lookup(texts, `notice:${notice.code}`) ?? texts.noticeUnknown;
  const { fetchedAt } = notice.params;
  const when =
    typeof fetchedAt === 'string' ? { fetchedAt: agoTextOf(texts, fetchedAt, shown.now) } : {};
  return filled(template, { ...notice.params, ...when, code: notice.code });
}

const SOURCE_KEYS = {
  openatelier: 'sourceOpenAtelier',
  author: 'sourcePersonal',
  'unknown-author': 'sourceUnknownAuthor',
} as const;

/** 列表里一行的 key：几段拼起来。 */
export function rowKey(...parts: readonly (string | number)[]): string {
  return parts.join('/');
}

/** 「插件」页签各处要的话：按现在的语言取文案、填参数。 */
export function usePluginText() {
  const texts = useText(pluginMessages);
  const display = useDisplayText();
  return {
    texts,
    display,
    /** 按键名取文案，没有就用 `fallback`。 */
    pick: (key: string, fallback: string): string => lookup(texts, key) ?? fallback,
    diagnostic: (info: PluginDiagnosticInfo, extra?: Params) =>
      diagnosticTextOf(texts, info, extra),
    action: (action: PluginCardAction) => actionTextOf(texts, action),
    operation: (operation: PluginOperation) => operationTextOf(texts, operation),
    checked: (fetchedAt: string | null, now: number) => checkedTextOf(texts, fetchedAt, now),
    /** 卡上的来源：系统、官方插件「OpenAtelier · 种类」，个人插件「作者 · 个人插件」。 */
    source: (card: Pick<PluginCardView, 'kind' | 'source'>): string =>
      formatMessage(texts[SOURCE_KEYS[card.source.by]], {
        kind: texts[`kind:${card.kind}`],
        author: 'author' in card.source ? card.source.author : '',
      }),
    /** 顶上一条提示写成一句话：名字取插件列表里的，列表里没有写 id；`now` 算「几分钟前」。 */
    notice: (notice: NoticeView, nameOf: (id: string) => DisplayText | undefined, now: number) => {
      const { pluginId } = notice;
      const name = pluginId === undefined ? undefined : nameOf(pluginId);
      const shownName = name === undefined ? pluginId : display(name);
      return noticeTextOf(texts, notice, { name: shownName, now });
    },
    /** 没做成的原因：按错误码写，不把 host 的中文原样写出来。 */
    failure: (failure: PluginActionFailure): string =>
      lookup(texts, `failure:${failure.code}`) ??
      formatMessage(texts.failureOther, { code: failure.code }),
  };
}

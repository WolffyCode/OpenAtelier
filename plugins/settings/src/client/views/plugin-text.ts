import {
  formatMessage,
  type DisplayText,
  type PluginDiagnosticInfo,
  type PluginOperation,
} from '@openatelier/sdk';
import {
  diagnosticMessages,
  diagnosticTextOf,
  fillMessage,
  useDisplayText,
  useText,
} from '@openatelier/ui';
import type { PluginCardAction, PluginCardView } from '../models/plugin-cards.ts';
import type { NoticeView } from '../models/plugin-notices.ts';
import type { PluginActionFailure } from '../models/plugins.ts';
import { pluginMessages } from '../plugin-messages.ts';

type Texts = ReturnType<typeof pluginMessages.pick>;
type Params = Readonly<Record<string, string | number>>;

const PERCENT = 100;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** 按键名取文案；表里没有（host 报了更新的码）回 undefined。 */
function lookup(texts: Texts, key: string): string | undefined {
  return Object.hasOwn(texts, key) ? (texts as Readonly<Record<string, string>>)[key] : undefined;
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
  texts: { readonly plugins: Texts; readonly diagnostics: Readonly<Record<string, string>> },
  notice: NoticeView,
  shown: { readonly name: string | undefined; readonly now: number },
): string {
  const extra = shown.name === undefined ? {} : { name: shown.name };
  if (notice.wording === 'uninstalled-personal') {
    return formatMessage(texts.plugins.uninstalledPersonalNotice, extra);
  }
  if (notice.wording === 'diagnostic') {
    return diagnosticTextOf(texts.diagnostics, { code: notice.code, params: notice.params }, extra);
  }
  const template = lookup(texts.plugins, `notice:${notice.code}`) ?? texts.plugins.noticeUnknown;
  const { fetchedAt } = notice.params;
  const when =
    typeof fetchedAt === 'string'
      ? { fetchedAt: agoTextOf(texts.plugins, fetchedAt, shown.now) }
      : {};
  return fillMessage(template, { ...notice.params, ...when, code: notice.code });
}

const SOURCE_SEPARATOR = ' · ';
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
  const diagnostics: Readonly<Record<string, string>> = useText(diagnosticMessages);
  const display = useDisplayText();
  return {
    texts,
    display,
    /** 按键名取文案，没有就用 `fallback`。 */
    pick: (key: string, fallback: string): string => lookup(texts, key) ?? fallback,
    /** 一个装着的插件此刻怎样（卡片、详情、「主机 › 概览」都照它写）；`null` 是正常在跑。 */
    status: (status: string | null): string =>
      (status === null ? undefined : lookup(texts, `cardStatus:${status}`)) ?? texts.statusRunning,
    diagnostic: (info: PluginDiagnosticInfo, extra?: Params) =>
      diagnosticTextOf(diagnostics, info, extra),
    action: (action: PluginCardAction) => actionTextOf(texts, action),
    operation: (operation: PluginOperation) => operationTextOf(texts, operation),
    checked: (fetchedAt: string | null, now: number) => checkedTextOf(texts, fetchedAt, now),
    /** 卡上的来源：系统、官方插件「OpenAtelier · 种类」（系统插件再写哪一层），个人插件「作者 · 个人插件」。 */
    source: (card: Pick<PluginCardView, 'kind' | 'source' | 'layer'>): string => {
      const source = formatMessage(texts[SOURCE_KEYS[card.source.by]], {
        kind: texts[`kind:${card.kind}`],
        author: 'author' in card.source ? card.source.author : '',
      });
      return card.layer === undefined
        ? source
        : `${source}${SOURCE_SEPARATOR}${texts[`layer:${card.layer}`]}`;
    },
    /** 顶上一条提示写成一句话：名字取插件列表里的，列表里没有写 id；`now` 算「几分钟前」。 */
    notice: (notice: NoticeView, nameOf: (id: string) => DisplayText | undefined, now: number) => {
      const { pluginId } = notice;
      const name = pluginId === undefined ? undefined : nameOf(pluginId);
      const shownName = name === undefined ? pluginId : display(name);
      return noticeTextOf({ plugins: texts, diagnostics }, notice, { name: shownName, now });
    },
    /** 没做成的原因：按错误码写，不把 host 的中文原样写出来。 */
    failure: (failure: PluginActionFailure): string =>
      lookup(texts, `failure:${failure.code}`) ??
      formatMessage(texts.failureOther, { code: failure.code }),
  };
}

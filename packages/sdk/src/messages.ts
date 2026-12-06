import { z } from 'zod';

/** 支持的界面语言。 */
export const LOCALES = ['zh-CN', 'en'] as const;

/** 一种界面语言。 */
export type Locale = (typeof LOCALES)[number];

/** 待翻译的文字：每种语言一份，由外壳按当前语言取出来显示。 */
export type LocalizedText = { readonly [locale in Locale]: string };

/** 外壳显示的文字：字符串是用户自己的内容，原样显示；`LocalizedText` 按当前语言显示。 */
export type DisplayText = string | LocalizedText;

/** {@link DisplayText} 的 schema：调用方经参数传过来、由界面按当前语言显示的文字（比如弹层的标题）用它校验。 */
export const displayTextSchema: z.ZodType<DisplayText, DisplayText> = z.union([
  z.string(),
  z.object({ 'zh-CN': z.string(), en: z.string() }),
]);

/** 一份界面文案的字典，见 {@link defineMessages}。 */
export interface Messages<Key extends string> {
  /** 取某个键的「待翻译的文字」，放进外壳显示的地方（卡片类型名、页签标题、菜单项）。 */
  readonly ref: (key: Key) => LocalizedText;
  /** 取某种语言的整份文案，视图里用。 */
  readonly pick: (locale: Locale) => Readonly<Record<Key, string>>;
}

/**
 * 定义一份界面文案的字典，中文、英文各一份，两份的键必须完全一样（类型检查会查）。
 * @throws 两份的键不一样时（绕过了类型检查）
 */
export function defineMessages<const Table extends Readonly<Record<string, string>>>(table: {
  readonly 'zh-CN': Table;
  readonly en: { readonly [key in keyof Table]: string };
}): Messages<Extract<keyof Table, string>> {
  type Key = Extract<keyof Table, string>;
  const chineseKeys = Object.keys(table['zh-CN']).toSorted();
  const englishKeys = Object.keys(table.en).toSorted();
  if (chineseKeys.join('\n') !== englishKeys.join('\n')) {
    throw new Error(
      `中文和英文文案的键不一样：${chineseKeys.join(',')} / ${englishKeys.join(',')}`,
    );
  }
  const byLocale: Readonly<Record<Locale, Readonly<Record<Key, string>>>> = table;
  return {
    ref: (key) => ({ 'zh-CN': byLocale['zh-CN'][key], en: byLocale.en[key] }),
    pick: (locale) => byLocale[locale],
  };
}

/** 按当前语言取出要显示的文字。 */
export function resolveText(text: DisplayText, locale: Locale): string {
  if (typeof text === 'string') {
    return text;
  }
  return text[locale];
}

/** 按语言标签（如 `navigator.language`）选界面语言：以 `zh` 开头用中文，其余用英文。 */
export function localeFromLanguageTag(languageTag: string): Locale {
  return languageTag.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

/**
 * 把文案里的 `{名字}` 换成对应的值，比如 `formatMessage('画布 {n}', { n: 2 })` 得到 `画布 2`。
 * 文案里有、`values` 里没有的占位符原样留着，方便发现漏传。
 */
export function formatMessage(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replaceAll(/\{(\w+)\}/g, (placeholder, name: string) => {
    const value = values[name];
    return value === undefined ? placeholder : String(value);
  });
}

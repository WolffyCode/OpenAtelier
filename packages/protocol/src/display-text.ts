import { z } from 'zod';

/** 支持的界面语言。 */
export const LOCALES = ['zh-CN', 'en'] as const;

/** 一种界面语言。 */
export type Locale = (typeof LOCALES)[number];

/** 待翻译的文字：每种语言一份，由界面按当前语言取出来显示。 */
export type LocalizedText = { readonly [locale in Locale]: string };

/** 界面显示的文字：字符串是用户自己的内容，原样显示；`LocalizedText` 按当前语言显示。 */
export type DisplayText = string | LocalizedText;

/**
 * {@link DisplayText} 的 schema：经参数、经协议传过来，由界面按当前语言显示的文字（弹层的标题、插件的显示名）用它校验。
 * 放在协议里，是因为 host 报插件的显示名也是这个形状。
 */
export const displayTextSchema: z.ZodType<DisplayText, DisplayText> = z.union([
  z.string(),
  z.object({ 'zh-CN': z.string(), en: z.string() }),
]);

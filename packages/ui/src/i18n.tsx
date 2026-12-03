import { resolveText, type DisplayText, type Locale, type Messages } from '@openatelier/sdk';
import { createContext, useCallback, useContext, type ReactNode } from 'react';

const LocaleContext = createContext<Locale>('zh-CN');

/** 给下面的界面定当前语言。 */
export function LocaleProvider(props: {
  readonly locale: Locale;
  readonly children: ReactNode;
}): ReactNode {
  return <LocaleContext value={props.locale}>{props.children}</LocaleContext>;
}

/** 当前语言。 */
export function useLocale(): Locale {
  return useContext(LocaleContext);
}

/** 当前语言的那一份文案。 */
export function useText<Key extends string>(
  messages: Messages<Key>,
): Readonly<Record<Key, string>> {
  return messages.pick(useLocale());
}

/** 把外壳显示的文字（字符串或待翻译的文字）按当前语言取出来。 */
export function useDisplayText(): (text: DisplayText) => string {
  const locale = useLocale();
  return useCallback((text: DisplayText) => resolveText(text, locale), [locale]);
}

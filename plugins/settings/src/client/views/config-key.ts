import { useCallback } from 'react';

/** 能拷贝配置项名的模型：有 `copyConfigKey` 命令（`models/config-key.ts`）。 */
interface CopiesConfigKey {
  readonly dispatch: (
    command: 'copyConfigKey',
    input: { readonly key: string },
  ) => Promise<unknown>;
}

/** 存进配置文件的一项在文件里叫什么：`<分类>.<名字>`，手改文件时好找（需求 0081）。 */
export function configKeyOf(category: string, item: string): string {
  return `${category}.${item}`;
}

/** 交给 `SettingsPane` 的剪贴板：拷贝配置项名发给这一页的模型（需求 0287）。 */
export function useCopyConfigKey(model: CopiesConfigKey): (key: string) => void {
  return useCallback((key: string) => void model.dispatch('copyConfigKey', { key }), [model]);
}

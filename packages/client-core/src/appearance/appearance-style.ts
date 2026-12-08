import { TEXT_SIZE_NAMES, type ResolvedAppearance } from '@openatelier/sdk';

/**
 * 外观拼成一整段 `:root{…}`（需求 0103）：颜色、阴影、`color-scheme`、字族、字号、行高。页面整块替换唯一一个
 * `<style>` 的文字，不逐个改变量：一次换完，不会越贴越多，也不会出现换了一半的一帧。
 */
export function appearanceStyleText(appearance: ResolvedAppearance): string {
  const { theme, colors, fonts, text, rows } = appearance;
  const declarations = [
    `color-scheme:${appearance.kind}`,
    ...Object.entries(colors).map(([name, value]) => `--oa-${name}:${value}`),
    ...Object.entries(theme.shadows).map(([name, value]) => `--oa-${name}:${value}`),
    `--oa-font-ui:${fonts.ui}`,
    `--oa-font-code:${fonts.code}`,
    ...TEXT_SIZE_NAMES.map((name) => `--oa-text-${name}:${text[name]}px`),
    `--oa-row-compact:${rows.compact}px`,
    `--oa-row:${rows.regular}px`,
  ];
  return `:root{${declarations.join(';')}}`;
}

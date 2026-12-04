import type { CardColor } from '@openatelier/sdk';

/** 主题 token：视图拿它给自己的元素配色、定字号和间距；值都是 CSS 变量，换主题时不用重画。 */
export interface ThemeTokens {
  readonly color: {
    readonly foreground: string;
    readonly mutedForeground: string;
    readonly border: string;
    readonly surface: string;
    readonly field: string;
    readonly accent: string;
    readonly danger: string;
  };
  readonly font: {
    readonly ui: string;
    readonly mono: string;
    readonly size: string;
    readonly smallSize: string;
  };
  readonly space: string;
  readonly radius: string;
}

/** 深色主题（现在只有这一种；配置体系做好后可以换）。 */
export const darkTheme: ThemeTokens = {
  color: {
    foreground: 'var(--oa-fg)',
    mutedForeground: 'var(--oa-fg-muted)',
    border: 'var(--oa-border)',
    surface: 'var(--oa-island)',
    field: 'var(--oa-field)',
    accent: 'var(--oa-accent-bright)',
    danger: 'var(--oa-danger)',
  },
  font: {
    ui: 'var(--oa-font-ui)',
    mono: 'var(--oa-font-mono)',
    size: 'var(--oa-font-size)',
    smallSize: 'var(--oa-font-size-small)',
  },
  space: 'var(--oa-space)',
  radius: 'var(--oa-radius)',
};

/** 卡片类型的颜色对应的主题 token；色值在 `theme.css` 里，换主题时只改那里。 */
export function cardColorValue(color: CardColor): string {
  return `var(--oa-card-${color})`;
}

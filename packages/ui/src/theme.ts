import type { CardColor } from '@openatelier/sdk';

/** 主题令牌：视图拿它给自己的元素配色、定字号和间距；值都是 CSS 变量，换主题、改字号时不用重画。 */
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
    readonly code: string;
    readonly size: string;
    readonly smallSize: string;
  };
  readonly space: string;
  readonly radius: string;
}

/** 令牌的 CSS 变量；值由外观运行时按主题和用户设置贴到页面上（需求 0103）。 */
export const themeTokens: ThemeTokens = {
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
    code: 'var(--oa-font-code)',
    size: 'var(--oa-text-base)',
    smallSize: 'var(--oa-text-sm)',
  },
  space: 'var(--oa-space)',
  radius: 'var(--oa-radius)',
};

/** 卡片类型的颜色对应的主题令牌；色值在每套主题里。 */
export function cardColorValue(color: CardColor): string {
  return `var(--oa-card-${color})`;
}

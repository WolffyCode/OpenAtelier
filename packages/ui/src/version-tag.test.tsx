import './theme.css';
import type { ReleaseChannel } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { renderForTest as render } from './render-testing.tsx';
import { VersionTag, versionTagOf } from './version-tag.tsx';

// 标签的字、版本号、软件的通道：JSX 的属性里不能写字面量，起了名字再用
const ALPHA = 'alpha';
const BETA = 'beta';
const RELEASE = 'release';
const BETA_APP: ReleaseChannel = BETA;
const ALPHA_VERSION = '0.1.0-alpha';
const BETA_VERSION = '0.1.0-beta';
const RELEASE_VERSION = '0.1.0-release';
const SEQUENCED_VERSION = '0.5.0-alpha.3';
const NOT_A_VERSION = 'dev-build';
const EMPTY_VERSION = '';

// 每个通道的小标用哪两个外观令牌：字色和底色
const CHANNEL_TOKENS = {
  alpha: { color: '--oa-warning', background: '--oa-warning-soft' },
  beta: { color: '--oa-link', background: '--oa-info-soft' },
  release: { color: '--oa-fg-muted', background: '--oa-wash-2' },
} as const;

// 一个令牌在这一页上算出来是什么（rgb 写法），跟取到的样式比
function tokenValue(property: 'color' | 'backgroundColor', token: string): string {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style[property] = `var(${token})`;
  const value = getComputedStyle(probe)[property];
  probe.remove();
  return value;
}

function styleOf(label: string): CSSStyleDeclaration {
  return getComputedStyle(page.getByText(label, { exact: true }).element());
}

describe('版本小标的拆法（需求 0111）', () => {
  test('三段号、通道；同一通道里出过几次的序号写进小标', () => {
    expect(versionTagOf('0.4.1-beta', 'beta')).toEqual({
      number: '0.4.1',
      label: 'beta',
      channel: 'beta',
      isAhead: false,
    });
    expect(versionTagOf('0.5.0-alpha.3+1a2b3c4d', 'beta')).toEqual({
      number: '0.5.0',
      label: 'alpha.3',
      channel: 'alpha',
      isAhead: true,
    });
  });

  test('比软件的通道更前才描边：beta 软件上的 alpha 插件算，release 插件不算', () => {
    expect(versionTagOf('0.1.0-alpha', 'beta')?.isAhead).toBe(true);
    expect(versionTagOf('0.1.0-release', 'beta')?.isAhead).toBe(false);
    expect(versionTagOf('0.1.0-beta', 'beta')?.isAhead).toBe(false);
  });

  test('不是完整版本号：不拆', () => {
    expect(versionTagOf('', 'alpha')).toBeNull();
    expect(versionTagOf('0.4.1', 'alpha')).toBeNull();
  });
});

describe('版本小标', () => {
  test('写三段号和通道小标，序号在小标里', async () => {
    render(<VersionTag version={SEQUENCED_VERSION} appChannel={BETA_APP} />);
    await expect.element(page.getByText('0.5.0', { exact: true })).toBeVisible();
    await expect.element(page.getByText('alpha.3', { exact: true })).toBeVisible();
  });

  test('三个通道各用自己的颜色令牌；更前的描边，一样的和更稳的不描', async () => {
    render(
      <>
        <VersionTag version={ALPHA_VERSION} appChannel={BETA_APP} />
        <VersionTag version={BETA_VERSION} appChannel={BETA_APP} />
        <VersionTag version={RELEASE_VERSION} appChannel={BETA_APP} />
      </>,
    );
    await expect.element(page.getByText(ALPHA, { exact: true })).toBeVisible();
    for (const [label, tokens] of Object.entries(CHANNEL_TOKENS)) {
      const style = styleOf(label);
      expect(style.color).toBe(tokenValue('color', tokens.color));
      expect(style.backgroundColor).toBe(tokenValue('backgroundColor', tokens.background));
    }
    expect(styleOf(ALPHA).boxShadow).not.toBe('none');
    expect(styleOf(BETA).boxShadow).toBe('none');
    expect(styleOf(RELEASE).boxShadow).toBe('none');
  });

  test('不是完整版本号：空串什么都不画，别的原样写出', async () => {
    const container = render(
      <>
        <VersionTag version={EMPTY_VERSION} appChannel={BETA_APP} />
        <VersionTag version={NOT_A_VERSION} appChannel={BETA_APP} />
      </>,
    );
    await expect.element(page.getByText(NOT_A_VERSION, { exact: true })).toBeVisible();
    expect(container.textContent).toBe(NOT_A_VERSION);
  });
});
